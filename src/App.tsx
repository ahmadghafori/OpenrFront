import { useEffect, useRef, useState } from 'react';
import { Alert, Avatar, Button, Card, Drawer, Empty, Form, Input, Layout, Select, Space, Spin, Statistic, Tag, Typography, message } from 'antd';
import { ApiOutlined, ArrowUpOutlined, BulbOutlined, CheckCircleFilled, ClockCircleOutlined, CommentOutlined, CreditCardOutlined, LogoutOutlined, MenuOutlined, PlusOutlined, RobotOutlined, SendOutlined, SettingOutlined, ThunderboltOutlined, UserOutlined } from '@ant-design/icons';
import { authApi, clearTokens, hasSession, onSessionExpired, saveTokens, userApi, type Balance, type Conversation, type Message as ChatMessage, type Model } from './api';

const { Sider, Content } = Layout;
const { Text, Title, Paragraph } = Typography;

function decodeUser(token: string) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return { name: payload.unique_name || payload.name || payload.email || 'کاربر Openr', email: payload.email || '' };
  } catch { return { name: 'کاربر Openr', email: '' }; }
}
function errorText(error: unknown) {
  const e = error as { response?: { data?: { message?: string; title?: string; detail?: string; errors?: Record<string, string[]> } }; message?: string };
  const validation = e.response?.data?.errors
    ? Object.values(e.response.data.errors).flat().join(' ')
    : '';
  return e.response?.data?.message || e.response?.data?.detail || e.response?.data?.title || validation || e.message || 'خطای نامشخص';
}
function balanceValue(value: Balance | null) {
  if (!value) return '—';
  const n = value.availableBalance ?? value.balance;
  return typeof n === 'number' ? n.toLocaleString('fa-IR', { maximumFractionDigits: 4 }) : '—';
}

export default function App() {
  const [authenticated, setAuthenticated] = useState(hasSession());
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authLoading, setAuthLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [balanceUnavailable, setBalanceUnavailable] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>();
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const [autoMode, setAutoMode] = useState(true);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [authError, setAuthError] = useState('');
  const [page, setPage] = useState<'chat' | 'account'>('chat');
  const [user, setUser] = useState({ name: 'کاربر Openr', email: '' });
  const bottomRef = useRef<HTMLDivElement>(null);

  const activeConversation = conversations.find(x => x.id === activeId);
  const selectedModelInfo = models.find(x => x.id === selectedModel);
  const canSend = prompt.trim().length > 0 && !sending && (autoMode ? models.length > 0 : Boolean(selectedModel));

  async function loadWorkspace() {
    setLoading(true);
    try {
      // Chat availability must not depend on the optional wallet summary request.
      const [m, c] = await Promise.all([userApi.models(), userApi.conversations()]);
      setModels(m.data);
      setConversations(c.data);
      setSelectedModel(current => current && m.data.some(x => x.id === current) ? current : m.data[0]?.id);
      if (c.data.length) {
        const first = c.data[0];
        setActiveId(current => current && c.data.some(x => x.id === current) ? current : first.id);
      } else {
        setActiveId(undefined);
      }
      try {
        const b = await userApi.balance();
        setBalance(b.data);
        setBalanceUnavailable(false);
      } catch {
        setBalance(null);
        setBalanceUnavailable(true);
      }
    } catch (e) {
      message.error('دریافت مدل‌ها یا گفتگوها ناموفق بود: ' + errorText(e));
    } finally { setLoading(false); }
  }
  async function loadMessages(id: string) {
    try { const r = await userApi.messages(id); setMessages(r.data); }
    catch (e) { message.error('دریافت گفتگو ناموفق بود: ' + errorText(e)); }
  }
  useEffect(() => onSessionExpired(() => {
    setAuthenticated(false);
    setModels([]);
    setConversations([]);
    setMessages([]);
    setBalance(null);
    setActiveId(undefined);
    message.warning('نشست شما منقضی شده است؛ لطفاً دوباره وارد شوید.');
  }), []);

  useEffect(() => {
    if (!authenticated) return;
    const token = localStorage.getItem('openr_access_token') || '';
    setUser(decodeUser(token));
    void loadWorkspace();
  }, [authenticated]);
  useEffect(() => { if (activeId) void loadMessages(activeId); else setMessages([]); }, [activeId]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, sending]);

  async function submitAuth(values: { email: string; displayName?: string; password: string }) {
    setAuthLoading(true); setAuthError('');
    try {
      const response = authMode === 'login'
        ? await authApi.login(values.email, values.password)
        : await authApi.register(values.email, values.displayName || '', values.password);
      saveTokens(response.data.accessToken, response.data.refreshToken);
      setAuthenticated(true);
    } catch (e) { setAuthError(errorText(e)); }
    finally { setAuthLoading(false); }
  }
  async function createConversation() {
    try {
      const r = await userApi.createConversation('گفتگوی جدید');
      setConversations(old => [r.data, ...old]); setActiveId(r.data.id); setMessages([]); setPage('chat'); setMobileMenu(false);
    } catch (e) { message.error('ساخت گفتگو ناموفق بود: ' + errorText(e)); }
  }
  async function sendMessage() {
    const text = prompt.trim(); if (!text || !canSend) return;
    setPrompt(''); setSending(true);
    const temporary: ChatMessage = { id: `tmp-${Date.now()}`, conversationId: activeId || '', role: 'user', content: text, createdAtUtc: new Date().toISOString() };
    setMessages(old => [...old, temporary]);
    try {
      // Manual mode uses the selected model. Auto uses the first model returned
      // by /api/models, which is already filtered to this user's active entitlements.
      // Both modes use the exact same conversation and direct-chat API path.
      let conversationId = activeId;
      if (!conversationId) {
        const created = await userApi.createConversation(text.slice(0, 48));
        conversationId = created.data.id;
        setActiveId(conversationId);
        setConversations(old => [created.data, ...old]);
      }
      const modelId = autoMode ? models[0]?.id : selectedModel;
      if (!modelId) throw new Error('هیچ مدل مجازی برای این حساب در دسترس نیست.');
      const result = await userApi.send(conversationId, text, modelId);
      const data = result.data;
      setMessages(old => [...old, data.assistantMessage]);
      setConversations(old => old.map(c => c.id === conversationId ? { ...c, updatedAtUtc: new Date().toISOString() } : c));
      void userApi.balance().then(r => { setBalance(r.data); setBalanceUnavailable(false); }).catch(() => setBalanceUnavailable(true));
    } catch (e) {
      setMessages(old => [...old, { id: `error-${Date.now()}`, conversationId: activeId || '', role: 'assistant', content: 'ارسال پیام با خطا مواجه شد: ' + errorText(e), createdAtUtc: new Date().toISOString() }]);
    } finally { setSending(false); }
  }
  async function logout() {
    try { await authApi.logout(); } catch { /* local session is cleared even if the API is unavailable */ }
    clearTokens(); setAuthenticated(false); setMessages([]); setConversations([]); setModels([]);
  }

  const nav = <div className="sidebar-content">
    <div className="brand"><div className="brand-mark"><ThunderboltOutlined /></div><div><b>openr</b><span>AI WORKSPACE</span></div></div>
    <Button type="primary" block size="large" icon={<PlusOutlined />} className="new-chat" onClick={createConversation}>گفتگوی جدید</Button>
    <div className="nav-caption">فضای کاری</div>
    <button className={page === 'chat' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('chat')}><CommentOutlined /> گفتگوها</button>
    <button className={page === 'account' ? 'nav-item active' : 'nav-item'} onClick={() => setPage('account')}><UserOutlined /> حساب کاربری</button>
    <div className="history-head"><span>گفتگوهای اخیر</span><span>{conversations.length.toLocaleString('fa-IR')}</span></div>
    <div className="conversation-list">
      {conversations.map(c => <button key={c.id} className={activeId === c.id ? 'conversation-item selected' : 'conversation-item'} onClick={() => { setActiveId(c.id); setPage('chat'); setMobileMenu(false); }}><span className="conversation-dot" />{c.title || 'گفتگوی بدون عنوان'}</button>)}
      {!conversations.length && <div className="empty-history">هنوز گفتگویی ندارید</div>}
    </div>
    <div className="sidebar-bottom">
      <div className="plan-chip"><div className="plan-icon"><ThunderboltOutlined /></div><div><b>حساب Openr</b><span>اعتبار و دسترسی مدل‌ها</span></div><CheckCircleFilled className="plan-check" /></div>
      <button className="profile-row" onClick={() => setPage('account')}><Avatar icon={<UserOutlined />} /> <span><b>{user.name}</b><small>{user.email}</small></span><SettingOutlined /></button>
    </div>
  </div>;

  if (!authenticated) return <div className="auth-page">
    <div className="auth-glow glow-one" /><div className="auth-glow glow-two" />
    <div className="auth-aside"><div className="brand brand-light"><div className="brand-mark"><ThunderboltOutlined /></div><div><b>openr</b><span>AI WORKSPACE</span></div></div><div className="auth-hero"><Tag color="purple">نسل جدید دستیار هوشمند</Tag><Title>ایده‌هایت را<br/><span>به جریان بینداز.</span></Title><Paragraph>همه مدل‌های هوش مصنوعی، در یک فضای کاری هوشمند و یکپارچه.</Paragraph><div className="hero-points"><span><CheckCircleFilled /> دسترسی به مدل‌های متنوع</span><span><CheckCircleFilled /> مدیریت هوشمند اعتبار</span><span><CheckCircleFilled /> گفتگوهای متمرکز و امن</span></div></div><div className="auth-footer">OPENR AI PLATFORM · 2026</div></div>
    <div className="auth-form-wrap"><Card className="auth-card" bordered={false}>
      <div className="mobile-brand"><div className="brand-mark"><ThunderboltOutlined /></div><b>openr</b></div>
      <div className="auth-heading"><Title level={2}>{authMode === 'login' ? 'خوش برگشتی!' : 'به Openr خوش آمدی'}</Title><Text type="secondary">{authMode === 'login' ? 'برای ادامه وارد حساب کاربری خود شو.' : 'حساب خود را بساز و شروع کن.'}</Text></div>
      <div className="auth-tabs"><button className={authMode === 'login' ? 'chosen' : ''} onClick={() => setAuthMode('login')}>ورود</button><button className={authMode === 'register' ? 'chosen' : ''} onClick={() => setAuthMode('register')}>ثبت‌نام</button></div>
      {authError && <Alert type="error" showIcon message={authError} className="auth-alert" />}
      <Form layout="vertical" onFinish={submitAuth} requiredMark={false}>
        {authMode === 'register' && <Form.Item label="نام نمایشی" name="displayName" rules={[{ required: true, message: 'نام نمایشی را وارد کنید' }]}><Input size="large" prefix={<UserOutlined />} placeholder="نام شما" /></Form.Item>}
        <Form.Item label="ایمیل" name="email" rules={[{ required: true, type: 'email', message: 'ایمیل معتبر وارد کنید' }]}><Input size="large" placeholder="name@example.com" /></Form.Item>
        <Form.Item label="رمز عبور" name="password" rules={[{ required: true, min: 12, message: 'رمز عبور باید حداقل ۱۲ کاراکتر باشد' }]}><Input.Password size="large" placeholder="حداقل ۱۲ کاراکتر" /></Form.Item>
        <Button type="primary" htmlType="submit" block size="large" loading={authLoading} className="auth-submit">{authMode === 'login' ? 'ورود به حساب' : 'ساخت حساب کاربری'} <ArrowUpOutlined /></Button>
      </Form>
      <div className="auth-secure"><CheckCircleFilled /> ارتباط امن با سرویس Openr</div>
    </Card><div className="auth-legal">با ورود به Openr، شرایط استفاده از سرویس را می‌پذیرید.</div></div>
  </div>;

  return <Layout className="app-shell">
    <Sider width={270} theme="light" className="desktop-sider">{nav}</Sider>
    <Drawer placement="right" open={mobileMenu} onClose={() => setMobileMenu(false)} width={290} closable={false} styles={{ body: { padding: 0 } }}>{nav}</Drawer>
    <Layout className="main-layout">
      <header className="topbar"><div className="topbar-right"><Button className="mobile-menu-btn" type="text" icon={<MenuOutlined />} onClick={() => setMobileMenu(true)} /><div><Text className="breadcrumb">فضای کاری</Text><span className="breadcrumb-sep">/</span><Text strong>{page === 'chat' ? 'گفتگو با هوش مصنوعی' : 'حساب کاربری'}</Text></div></div><div className="topbar-left"><div className="connection"><span /> سرویس متصل</div><Button type="text" icon={<LogoutOutlined />} onClick={logout}>خروج</Button></div></header>
      <Content className="main-content">
        {page === 'account' ? <div className="account-page"><div className="page-intro"><div><Tag color="blue">حساب من</Tag><Title level={2}>مدیریت حساب کاربری</Title><Text type="secondary">اطلاعات و وضعیت دسترسی حساب شما</Text></div></div><div className="account-grid"><Card className="account-card"><Avatar size={58} icon={<UserOutlined />} /><Title level={4}>{user.name}</Title><Text type="secondary">{user.email}</Text><div className="account-divider" /><div className="account-detail"><span>شناسه حساب</span><Text copyable>{decodeUser(localStorage.getItem('openr_access_token') || '').email || 'از طریق توکن'}</Text></div><div className="account-detail"><span>وضعیت</span><Tag color="success">فعال</Tag></div></Card><Card className="account-card"><Title level={4}>مدل‌های در دسترس</Title><Paragraph type="secondary">این فهرست مستقیماً از API و بر اساس پلن و مجوزهای حساب شما دریافت می‌شود.</Paragraph><div className="model-tags">{models.map(m => <Tag key={m.id} color="processing">{m.displayName}</Tag>)}</div>{!models.length && <Empty description="مدلی برای حساب شما فعال نیست" />}</Card></div></div> :
        <div className="chat-page">
          <div className="chat-heading"><div><div className="eyebrow"><span className="eyebrow-dot" /> OPENR INTELLIGENCE</div><Title level={2}>دستیار هوشمند شما</Title><Text type="secondary">هر چیزی در ذهنته، از اینجا شروع کن.</Text></div><div className="model-indicator"><div className="model-indicator-icon"><RobotOutlined /></div><div><small>مدل‌های فعال شما</small><b>{models.length.toLocaleString('fa-IR')} مدل در دسترس</b></div></div></div>
          <div className="stats-row">
            <Card className="stat-card"><div className="stat-icon purple"><CreditCardOutlined /></div><Statistic title="اعتبار باقی‌مانده" value={balanceValue(balance)} suffix={balance?.currency || ''} /></Card>
            <Card className="stat-card"><div className="stat-icon blue"><ApiOutlined /></div><Statistic title="مدل‌های قابل استفاده" value={models.length} /></Card>
            <Card className="stat-card"><div className="stat-icon green"><CommentOutlined /></div><Statistic title="تعداد گفتگوها" value={conversations.length} /></Card>
          </div>
          {balanceUnavailable && <Alert type="warning" showIcon message="نمایش موجودی موقتاً در دسترس نیست؛ اما می‌توانید گفتگو را شروع کنید." style={{ marginBottom: 14 }} />}
          <div className="workspace">
            <div className="workspace-top"><div><div className="workspace-title"><span className="assistant-avatar"><RobotOutlined /></span><div><b>{activeConversation?.title || 'گفتگوی جدید'}</b><small><span className="online-dot" /> دستیار Openr آماده پاسخگویی است</small></div></div></div><Space><Button type="text" icon={<ClockCircleOutlined />} onClick={() => void loadWorkspace()} title="بروزرسانی" /><Button type="text" icon={<PlusOutlined />} onClick={createConversation}>گفتگوی جدید</Button></Space></div>
            <div className="messages-area">
              {loading ? <div className="loading-area"><Spin size="large" /><Text type="secondary">در حال آماده‌سازی فضای کاری...</Text></div> : messages.length === 0 ? <div className="welcome-state"><div className="welcome-orb"><div><RobotOutlined /></div><i /><i /><i /></div><Title level={3}>سلام {user.name.split(' ')[0]}! 👋</Title><Paragraph>من دستیار هوشمند Openr هستم. چه کاری می‌تونم برات انجام بدم؟</Paragraph><div className="suggestions"><button onClick={() => setPrompt('برای من یک برنامه یادگیری هوش مصنوعی طراحی کن.') }><BulbOutlined /><span>برنامه یادگیری طراحی کن</span><ArrowUpOutlined /></button><button onClick={() => setPrompt('این ایده را تحلیل کن و راهکارهای اجرایی پیشنهاد بده.') }><ThunderboltOutlined /><span>یک ایده را تحلیل کن</span><ArrowUpOutlined /></button><button onClick={() => setPrompt('یک قطعه کد را بررسی و بهینه‌سازی کن.') }><ApiOutlined /><span>در کدنویسی کمکم کن</span><ArrowUpOutlined /></button></div></div> :
              <div className="message-list">{messages.map(m => <div key={m.id} className={m.role === 'user' ? 'message-row user-message' : 'message-row assistant-message'}><Avatar className={m.role === 'user' ? 'message-avatar user-avatar' : 'message-avatar ai-avatar'} icon={m.role === 'user' ? <UserOutlined /> : <RobotOutlined />} /><div className="message-body"><div className="message-meta"><b>{m.role === 'user' ? 'شما' : 'Openr AI'}</b><small>{new Date(m.createdAtUtc).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}</small></div><div className="message-bubble">{m.content}</div></div></div>)}{sending && <div className="message-row assistant-message"><Avatar className="message-avatar ai-avatar" icon={<RobotOutlined />} /><div className="message-body"><div className="message-meta"><b>Openr AI</b></div><div className="message-bubble typing"><i/><i/><i/></div></div></div>}<div ref={bottomRef} /></div>}
            </div>
            <div className="composer-wrap"><div className="composer-settings"><div className="mode-switch"><button className={autoMode ? 'mode-active' : ''} onClick={() => setAutoMode(true)}><ThunderboltOutlined /> حالت هوشمند Auto</button><button className={!autoMode ? 'mode-active' : ''} onClick={() => setAutoMode(false)}><SettingOutlined /> انتخاب مدل</button></div>{!autoMode && <Select value={selectedModel} onChange={setSelectedModel} placeholder="انتخاب مدل" className="model-select" size="small" options={models.map(m => ({ value: m.id, label: m.displayName }))} />}</div>
              <div className="composer"><Input.TextArea value={prompt} onChange={e => setPrompt(e.target.value)} onPressEnter={e => { if (!e.shiftKey) { e.preventDefault(); void sendMessage(); } }} autoSize={{ minRows: 1, maxRows: 5 }} placeholder="پیامت رو اینجا بنویس..." disabled={!models.length || sending} /><div className="composer-actions"><span>{autoMode ? 'استفاده از اولین مدل مجاز' : selectedModelInfo?.displayName || 'مدل انتخاب نشده'} · Shift + Enter برای خط جدید</span><Button type="primary" shape="circle" icon={<SendOutlined />} disabled={!canSend} loading={sending} onClick={sendMessage} /></div></div>
              {!models.length && <Alert type="warning" showIcon message="در حال حاضر مدلی برای حساب شما فعال نیست. از مدیر سامانه بخواهید دسترسی مدل‌ها را بررسی کند." />}
              <div className="composer-footnote"><span><CheckCircleFilled /> گفتگوهای شما به‌صورت امن ذخیره می‌شوند</span><span>پاسخ‌های هوش مصنوعی ممکن است نیاز به بررسی داشته باشند.</span></div>
            </div>
          </div>
        </div>}
      </Content>
    </Layout>
  </Layout>;
}
