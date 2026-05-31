import React, { useState, useEffect } from 'react';
import { Play, Eye, Plus, ShieldCheck, Settings, Users, ArrowRight, RefreshCw, CheckCircle2, ChevronRight, Check, Trash2, Rocket, FileText, Megaphone } from 'lucide-react';
import { Toaster, toast } from 'sonner';
import { motion } from 'motion/react';
import { Session } from './types';

const DEFAULT_TEMPLATE = `🚨 **All Expired Course Links Are Live Again!**

Here are all the previously expired course links.

{{LINKS}}

⚡️ *Limited Access Available* — Only the first 30 minutes will be able to join that channel successfully.

⏳ Join fast before the time ends!

😎 Don't Panic if you missed your chance we will post links on a weekly basis.`;

const getInitialTime = (offsetHours: number = 1) => {
  const d = new Date();
  d.setHours(d.getHours() + offsetHours);
  d.setMinutes(0, 0, 0);
  const YYYY = d.getFullYear();
  const MM = String(d.getMonth() + 1).padStart(2, '0');
  const DD = String(d.getDate()).padStart(2, '0');
  const HH = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${YYYY}-${MM}-${DD}T${HH}:${mm}`;
};

const renderTgPreview = (templateStr: string, links: {title: string}[]) => {
  const formattedLines = templateStr.split('\n');
  const result: React.ReactNode[] = [];
  
  const parseLine = (line: string, key: string) => {
      let html = line
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
          .replace(/__([^_]+)__/g, '<i>$1</i>')
          .replace(/\*([^*]+)\*/g, '<b>$1</b>');
      return <div key={key} dangerouslySetInnerHTML={{ __html: html }} className="min-h-[1.5em] text-[15px] leading-relaxed break-words whitespace-pre-wrap text-[#e4e4e9]" />;
  };

  let counter = 0;
  formattedLines.forEach((line) => {
      if (line.includes('{{LINKS}}')) {
          const parts = line.split('{{LINKS}}');
          if (parts[0]) result.push(parseLine(parts[0], `p-${counter++}`));
          
          links.forEach((l, i) => {
              result.push(
                  <div key={`link-${counter++}-${i}`} className="my-1.5 text-[15px]">
                      <a href="#" className="text-[#5eb5f7] hover:underline break-words font-medium" onClick={(e) => e.preventDefault()}>
                          {l.title}
                      </a>
                  </div>
              )
          });
          
          if (parts[1]) result.push(parseLine(parts[1], `p-${counter++}`));
      } else {
          result.push(parseLine(line, `l-${counter++}`));
      }
  });
  return result;
};

export default function App() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedSession, setSelectedSession] = useState<string>('');
  
  const [channels, setChannels] = useState<{id: string, title: string}[]>([]);
  const [selectedMainChannel, setSelectedMainChannel] = useState('');
  const [selectedSourceChannels, setSelectedSourceChannels] = useState<string[]>([]);
  
  const [postTime, setPostTime] = useState(getInitialTime(1));
  const [expiryTime, setExpiryTime] = useState(getInitialTime(2));
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);

  const [isFetchingChannels, setIsFetchingChannels] = useState(false);
  const [step, setStep] = useState(1);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishSuccess, setPublishSuccess] = useState(false);

  // Login
  const [showLogin, setShowLogin] = useState(false);
  const [loginStep, setLoginStep] = useState<1 | 2 | 3>(1);
  const [lName, setLName] = useState('');
  const [lPhone, setLPhone] = useState('');
  const [lCode, setLCode] = useState('');
  const [lPassword, setLPassword] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [phoneCodeHash, setPhoneCodeHash] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const fetchSessions = async () => {
    try {
      const res = await fetch('/api/sessions');
      const data = await res.json();
      setSessions(data);
      setSelectedSession(prev => {
        if (data.length > 0 && (!prev || !data.find((s: any) => s.id === prev))) {
          return data[0].id;
        }
        if (data.length === 0) return "";
        return prev;
      });
    } catch (e) {
      console.error("Failed to load sessions", e);
    }
  };

  useEffect(() => {
    fetchSessions();
  }, []);

  const handleSendCode = async () => {
    setIsLoggingIn(true);
    try {
      if (!lPhone) throw new Error("Please enter a phone number!");
      const res = await fetch('/api/auth/sendCode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: lPhone })
      });
      if (!res.ok) {
        let errText = await res.text();
        try {
          const js = JSON.parse(errText);
          throw new Error(js.error || "Failed to send code");
        } catch(e) {
          throw new Error(`Server Error (${res.status}): ` + errText.substring(0, 40));
        }
      }
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setSessionId(data.sessionId);
      setPhoneCodeHash(data.phoneCodeHash);
      setLoginStep(2);
      toast.success("Yay! Code sent successfully! 🎉");
    } catch (e: any) {
      toast.error(e.message || "Failed to send code 😢");
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    try {
      const res = await fetch('/api/auth/signIn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, phone: lPhone, phoneCodeHash, code: lCode, password: lPassword, name: lName || 'My Awesome Account' })
      });
      let data;
      const text = await res.text();
      try {
        data = JSON.parse(text);
      } catch(e) {
        throw new Error(`Server Error (${res.status}): ` + text.substring(0, 40));
      }
      
      if (res.status === 401 && data.error === "SESSION_PASSWORD_NEEDED") {
        setLoginStep(3);
        return;
      }
      if (!res.ok) throw new Error(data.error || "Sign in failed");
      
      if (data.error) throw new Error(data.error);
      
      await fetchSessions();
      setSelectedSession(data.id);
      setShowLogin(false);
      toast.success("Signed in successfully! 🚀");
      setLName(''); setLPhone(''); setLCode(''); setLPassword(''); setLoginStep(1);
    } catch (e: any) {
      toast.error(e.message || "Sign in failed 😢");
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!selectedSession) return;
    try {
      const res = await fetch(`/api/sessions/${selectedSession}`, { method: 'DELETE' });
      const text = await res.text();
      if (!res.ok) {
          let msg = "Failed to remove account";
          try { msg = JSON.parse(text).error || msg; } catch(e){}
          throw new Error(msg);
      }
      await fetchSessions();
      setSelectedSession('');
      setChannels([]);
      toast.success("Account removed! 🧹");
    } catch (e: any) {
      toast.error("Oops! Error removing: " + e.message);
    }
  };

  const fetchChannels = async () => {
    if (!selectedSession) return;
    setIsFetchingChannels(true);
    try {
      const sess = sessions.find(s => s.id === selectedSession);
      const res = await fetch('/api/channels/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionString: sess?.sessionString, apiId: sess?.apiId, apiHash: sess?.apiHash })
      });
      const text = await res.text();
      let data: any = {};
      try { data = JSON.parse(text); } catch(err) {}
      if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
      if (data.error) throw new Error(data.error);
      
      const filtered = data.channels || [];
      setChannels(filtered);
      
      setStep(2); 
      toast.success("Awesome! Channels loaded! 🌟");
    } catch (e: any) {
      toast.error("Oops! Couldn't load channels: " + e.message);
    } finally {
      setIsFetchingChannels(false);
    }
  };

  const startJob = async () => {
    try {
      setIsPublishing(true);
      const sess = sessions.find(s => s.id === selectedSession);
      const items = channels.filter(c => selectedSourceChannels.includes(c.id)).map(c => ({ label: c.title, lookup: c.id }));

      const res = await fetch('/api/job/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionString: sess?.sessionString,
          apiId: sess?.apiId,
          apiHash: sess?.apiHash,
          mainChannel: selectedMainChannel,
          postTimeStr: new Date(postTime).toISOString(),
          expiryTimeStr: new Date(expiryTime).toISOString(),
          items,
          template
        })
      });
      const txt = await res.text();
      let data: any = {};
      try { data = JSON.parse(txt); } catch(err) {}

      if (!res.ok) throw new Error(data.error || `Server Error (${res.status}): ` + txt.substring(0, 40));
      if (data.error) throw new Error(data.error);
      
      toast.success("Hooray! Job successfully scheduled! 🚀");
      setStep(1); // Go back to step 1
      // Reset some states
      setSelectedSourceChannels([]);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setIsPublishing(false);
    }
  };

  // Fun helper styles
  const btnBase = "transform transition-all active:scale-95 font-black text-lg py-4 px-8 rounded-full shadow-[0_8px_0_0] active:shadow-[0_0px_0_0] active:translate-y-2 flex items-center justify-center gap-3";
  const btnPrimary = `${btnBase} bg-amber-400 text-amber-900 shadow-amber-600 hover:bg-amber-300 border-4 border-amber-900`;
  const btnSecondary = `${btnBase} bg-sky-300 text-sky-900 shadow-sky-600 hover:bg-sky-200 border-4 border-sky-900`;
  const btnSuccess = `${btnBase} bg-emerald-400 text-emerald-900 shadow-emerald-700 hover:bg-emerald-300 border-4 border-emerald-900 text-xl py-5 px-10 w-full md:w-auto mx-auto`;
  const cardBase = "bg-white border-4 border-slate-900 rounded-[2rem] shadow-[8px_8px_0px_0px_rgba(15,23,42,1)] p-6 md:p-8 relative overflow-hidden";

  return (
    <div className="min-h-screen bg-pink-100/50 text-slate-800 font-sans p-4 sm:p-8 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')]">
      <div className="max-w-5xl mx-auto flex flex-col min-h-[90vh]">
        
        <header className="mb-10 text-center space-y-4">
          <h1 className="text-5xl md:text-6xl font-black tracking-tighter text-slate-900 drop-shadow-md">
            <span className="text-pink-500">Magic</span> Scheduler ✨
          </h1>
          <p className="text-xl md:text-2xl font-bold tracking-tight text-indigo-700 bg-white/60 inline-block px-6 py-2 rounded-full border-2 border-indigo-200/50">
            Create awesome invite posts in 3 easy steps!
          </p>
        </header>

        {/* Playful timeline */}
        <div className="flex items-center justify-center gap-3 mb-10 text-xl font-black select-none flex-wrap">
          {[ 'Account', 'Setup Main', 'Preview', 'Done' ].map((label, idx) => {
             // Let's compute a "visual step" or map the step number to the timeline
             // step 1: Account
             // step 2: Setup Main
             // step 3: Preview
             let isCurrent = false;
             let isPast = false;
             if (idx === 0) { isCurrent = step === 1; isPast = step > 1; }
             if (idx === 1) { isCurrent = step === 2; isPast = step > 2; }
             if (idx === 2) { isCurrent = step === 3; isPast = step > 3; }
             if (idx === 3) { isCurrent = false; isPast = false; }
             
             return (
            <React.Fragment key={label}>
              <div className={`flex items-center gap-2 px-6 py-2.5 rounded-full border-4 ${
                isCurrent ? 'bg-amber-300 border-slate-900 shadow-[4px_4px_0_0_rgba(15,23,42,1)] text-slate-900 transform -rotate-1' 
                : isPast ? 'bg-emerald-200 border-emerald-700 text-emerald-800' : 'bg-slate-100 border-slate-300 text-slate-400'
              }`}>
                {isPast && <Check className="w-5 h-5" />}
                {label}
              </div>
              {idx < 3 && <ChevronRight className="w-6 h-6 text-slate-300 hidden sm:block" />}
            </React.Fragment>
          )})}
        </div>
        
        <div className="flex-1 w-full relative">
          
          {/* STEP 1 */}
          {step === 1 && (
            <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className={`${cardBase}`}>
                <div className="text-center mb-10">
                  <h2 className="text-4xl font-black text-slate-900 flex items-center justify-center gap-3">
                    <ShieldCheck className="w-10 h-10 text-indigo-500 fill-current" /> Who are you?
                  </h2>
                  <p className="text-xl font-medium text-slate-500 mt-3">Pick your Telegram account to start doing magic!</p>
                </div>
                
                <div className="flex flex-col gap-6 max-w-md mx-auto w-full">
                   {sessions.length > 0 ? (
                       <select 
                         className="w-full text-center appearance-none bg-indigo-50 border-4 border-slate-900 rounded-3xl p-5 text-2xl font-black focus:outline-none focus:ring-4 focus:ring-amber-300 shadow-[4px_4px_0_0_rgba(15,23,42,1)] cursor-pointer"
                         value={selectedSession}
                         onChange={e => setSelectedSession(e.target.value)}
                       >
                         {sessions.map(s => <option key={s.id} value={s.id}>🤖 {s.name || s.phone}</option>)}
                       </select>
                   ) : (
                       <div className="text-center p-8 bg-slate-50 rounded-[2rem] border-4 border-dashed border-slate-300">
                          <div className="text-6xl mb-4">👻</div>
                          <p className="text-xl font-bold text-slate-400">No accounts linked yet.</p>
                       </div>
                   )}

                   <button onClick={() => setShowLogin(true)} className={`${btnSecondary} w-full mt-2`}>
                     <Plus className="w-6 h-6 stroke-[3]" /> Add a New Account!
                   </button>
                   
                   {sessions.length > 0 && selectedSession && (
                       <button type="button" onClick={handleDeleteSession} className="mt-4 text-rose-500 font-bold hover:text-rose-600 transition-colors flex justify-center items-center gap-2 group">
                         <div className="bg-rose-100 p-2 rounded-full group-hover:bg-rose-200 transition-colors">
                           <Trash2 className="w-5 h-5" />
                         </div>
                         Remove this account
                       </button>
                   )}

                   <div className="pt-8">
                     <button 
                       onClick={fetchChannels} 
                       disabled={!selectedSession || isFetchingChannels}
                       className={`${btnPrimary} w-full ${(!selectedSession || isFetchingChannels) ? 'opacity-50 cursor-not-allowed' : ''}`}
                     >
                       {isFetchingChannels ? <><RefreshCw className="w-6 h-6 animate-spin" /> Digging...</> : "Let's Go! 🏃‍♂️"}
                     </button>
                   </div>
                </div>
              </motion.div>
            )}

            {/* STEP 2: Setup Channels & Links */}
            {step === 2 && (
              <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className={`${cardBase}`}>
                <div className="text-center mb-8">
                   <h2 className="text-4xl font-black text-slate-900 inline-block bg-amber-200 px-6 py-2 rounded-2xl transform -rotate-1 border-4 border-slate-900 shadow-[4px_4px_0_0_rgba(15,23,42,1)]">Mission Setup 🎯</h2>
                </div>

                <div className="grid lg:grid-cols-2 gap-8">
                  {/* Left Column: Channels */}
                  <div className="space-y-6 flex flex-col items-stretch">
                     {/* Destination */}
                     <div className="bg-sky-50 border-4 border-slate-900 p-5 rounded-3xl shadow-[4px_4px_0_0_rgba(15,23,42,1)] space-y-4">
                       <div>
                         <label className="text-xl font-black text-slate-800 block mb-2">1. Main Target 📢</label>
                         <select 
                           className="w-full bg-white border-2 border-slate-900 rounded-xl p-3 text-lg font-bold focus:outline-none focus:ring-4 focus:ring-sky-300 shadow-sm cursor-pointer"
                           value={selectedMainChannel}
                           onChange={e => setSelectedMainChannel(e.target.value)}
                         >
                           <option value="" disabled>-- Pick a Channel --</option>
                           {channels.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                         </select>
                       </div>
                     </div>

                     <div className="bg-emerald-50 border-4 border-slate-900 p-5 rounded-3xl shadow-[4px_4px_0_0_rgba(15,23,42,1)] flex-1 flex flex-col max-h-[350px]">
                        <div className="flex justify-between items-center mb-3">
                           <span className="text-xl font-black text-emerald-900">2. Target Courses 🎁</span>
                           <div className="flex gap-2">
                               <button onClick={() => setSelectedSourceChannels(channels.map(c => c.id))} className="px-2 py-1 bg-emerald-200 text-emerald-900 font-bold rounded hover:bg-emerald-300 border-2 border-slate-900 text-xs">All</button>
                               <button onClick={() => setSelectedSourceChannels([])} className="px-2 py-1 bg-white text-slate-900 font-bold rounded hover:bg-slate-200 border-2 border-slate-900 text-xs">None</button>
                           </div>
                        </div>
                        
                        <div className="flex-1 overflow-y-auto bg-white rounded-xl border-2 border-slate-900 p-2 space-y-1 shadow-inner scrollbar-thin">
                               {channels.map(c => (
                                 <label key={c.id} className={`flex items-center gap-3 p-2 rounded-lg border-2 cursor-pointer transition-all ${selectedSourceChannels.includes(c.id) ? 'bg-emerald-100 border-emerald-500 shadow-sm' : 'bg-slate-50 border-slate-200 hover:border-slate-400 hover:bg-white'}`}>
                                   <input 
                                     type="checkbox" 
                                     checked={selectedSourceChannels.includes(c.id)}
                                     onChange={(e) => {
                                       if (e.target.checked) setSelectedSourceChannels([...selectedSourceChannels, c.id]);
                                       else setSelectedSourceChannels(selectedSourceChannels.filter(id => id !== c.id));
                                     }}
                                     className="w-6 h-6 text-emerald-500 rounded border-2 border-slate-900 focus:ring-emerald-400 bg-white"
                                   />
                                   <span className="text-base font-bold text-slate-800 line-clamp-1">{c.title}</span>
                                 </label>
                               ))}
                        </div>
                     </div>
                  </div>
                  
                  {/* Right Column: Time Setup */}
                  <div className="bg-rose-50 border-4 border-slate-900 p-5 rounded-3xl shadow-[4px_4px_0_0_rgba(15,23,42,1)] flex flex-col h-full space-y-6">
                     <h3 className="text-2xl font-black text-rose-900 mb-2">Time Setup ⏰</h3>
                     <div className="space-y-4">
                         <div>
                           <label className="text-lg font-black text-slate-800 block mb-2">Post Time ⏰</label>
                           <input 
                             type="datetime-local" 
                             value={postTime} 
                             onChange={e => setPostTime(e.target.value)}
                             className="w-full bg-white border-2 border-slate-900 rounded-xl p-3 font-bold focus:outline-none focus:ring-4 focus:ring-rose-300"
                           />
                         </div>
                         <div>
                           <label className="text-lg font-black text-rose-800 block mb-2">Link Expiry 💥</label>
                           <input 
                             type="datetime-local" 
                             value={expiryTime} 
                             onChange={e => setExpiryTime(e.target.value)}
                             className="w-full bg-white border-2 border-slate-900 rounded-xl p-3 font-bold focus:outline-none focus:ring-4 focus:ring-rose-300"
                           />
                         </div>
                     </div>
                  </div>
                </div>

                <div className="flex justify-between items-center pt-8 mt-auto flex-wrap gap-4">
                   <button onClick={() => setStep(1)} className={`${btnBase} bg-slate-200 text-slate-800 shadow-slate-400 hover:bg-slate-300 border-4 border-slate-800 py-3 px-6`}>Go Back 👈</button>
                   <button 
                     onClick={() => {
                        if (!selectedMainChannel) { toast.error("Oops! Tell me where to post first!"); return; }
                        if (selectedSourceChannels.length === 0) { toast.error("You need to pick at least 1 course channel!"); return; }
                        
                        const pTs = new Date(postTime).getTime();
                        const currentTs = Date.now();
                        
                        if (pTs <= currentTs) {
                          toast.error("Whoops! The Post Date & Time must be in the future!");
                          return;
                        }
                        
                        const eTs = new Date(expiryTime).getTime();
                        if (eTs <= currentTs + (5 * 60 * 1000)) {
                          toast.error("Expiry Time should be at least 5 minutes in the future! ⏰");
                          return;
                        }
                        if (eTs <= pTs) {
                          toast.error("The links cannot expire before they are posted! 😆");
                          return;
                        }

                        setStep(3);
                     }} 
                     className={`${btnPrimary} py-3 px-8`}
                   >
                     Next: Preview ➡️
                   </button>
                </div>
              </motion.div>
            )}

            {/* STEP 3: Preview */}
            {step === 3 && (
              <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className={`${cardBase}`}>
                <div className="text-center mb-8">
                   <h2 className="text-4xl font-black text-slate-900 inline-block bg-indigo-200 px-6 py-2 rounded-2xl transform rotate-1 border-4 border-slate-900 shadow-[4px_4px_0_0_rgba(15,23,42,1)]">Preview & Publish 🚀</h2>
                </div>

                <div className="grid lg:grid-cols-2 gap-8 h-auto lg:h-[600px]">
                  <div className="bg-amber-50 border-4 border-slate-900 p-5 rounded-3xl shadow-[4px_4px_0_0_rgba(15,23,42,1)] flex flex-col h-[500px] lg:h-full">
                     <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3 text-xl font-black text-slate-800">
                           <FileText className="w-6 h-6 text-amber-500 fill-current" /> Post Template
                        </div>
                     </div>
                     <p className="font-bold text-sm text-slate-600 mb-3">Markdown Allowed! Use <code className="bg-white text-indigo-600 px-1 rounded-md border-slate-900 mx-1">**bold**</code> or <code className="bg-white text-indigo-600 px-1 rounded-md border-slate-900 mx-1">__italic__</code>. Use <code className="bg-white text-rose-600 px-1 rounded-md border-2 border-slate-900 font-mono mx-1">{"{{LINKS}}"}</code>.</p>
                     
                     <textarea 
                       value={template}
                       onChange={e => setTemplate(e.target.value)}
                       className="w-full flex-1 border-4 border-slate-900 rounded-2xl p-4 text-base font-mono font-bold bg-white focus:outline-none focus:ring-4 focus:ring-amber-300 resize-none leading-relaxed shadow-inner whitespace-pre-wrap"
                     />
                  </div>

                  <div className="flex flex-col h-[500px] lg:h-full bg-slate-200 rounded-3xl border-4 border-slate-900 shadow-[4px_4px_0_0_rgba(15,23,42,1)] overflow-hidden">
                     <div className="bg-slate-300 p-3 font-bold text-slate-800 flex items-center justify-between border-b-4 border-slate-900">
                         <div className="flex items-center gap-2">
                             <Eye className="w-5 h-5 text-indigo-600" />
                             Live Preview
                         </div>
                     </div>
                     <div className="flex-1 overflow-y-auto p-4 w-full h-full relative" style={{ backgroundColor: '#0f172a' }}>
                         <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-[#182533]/80 backdrop-blur-sm text-white/70 text-xs font-bold px-3 py-1 rounded-full z-10 text-center shadow-sm">
                             Scheduled for {new Date(postTime).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                         </div>

                         <div className="max-w-md mx-auto w-full bg-[#182533] rounded-2xl rounded-bl-sm shadow-sm overflow-hidden mb-8 mt-10 relative">
                            <div className="p-3 pl-4 relative">
                               <div className="text-[#5eb5f7] font-semibold text-[15px] mb-1">
                                   {channels.find(c => c.id === selectedMainChannel)?.title || "Main Channel"}
                               </div>
                               
                               <div className="mt-1 pb-4">
                                   {renderTgPreview(template, channels.filter(c => selectedSourceChannels.includes(c.id)).map(c => ({ title: c.title })))}
                               </div>
                               
                               <div className="absolute right-3 bottom-1.5 text-[#6c7883] text-xs font-medium">
                                   {new Date(postTime).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                               </div>
                            </div>
                         </div>
                     </div>
                  </div>
                </div>

                <div className="flex justify-between items-center pt-8 flex-wrap gap-4">
                   <button onClick={() => setStep(2)} className={`${btnBase} bg-slate-200 text-slate-800 shadow-slate-400 hover:bg-slate-300 border-4 border-slate-800 py-3 px-6`}>Go Back 👈</button>
                   <button 
                     onClick={() => startJob()} 
                     disabled={isPublishing} 
                     className={btnSuccess}
                   >
                     {isPublishing ? "Brewing Potions... 🧪" : <><Rocket className="w-8 h-8" /> Launch to Telegram!</>}
                   </button>
                </div>
              </motion.div>
            )}
          </div>

      </div>

      {showLogin && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <motion.div initial={{ scale: 0.8, y: 100, rotate: 2 }} animate={{ scale: 1, y: 0, rotate: 0 }} className="bg-amber-50 rounded-[3rem] w-full max-w-md shadow-[12px_12px_0_0_rgba(15,23,42,1)] border-4 border-slate-900 overflow-hidden relative">
            
            <div className="bg-amber-300 p-8 text-center border-b-4 border-slate-900">
              <div className="w-20 h-20 bg-white border-4 border-slate-900 rounded-full flex items-center justify-center mx-auto mb-4 shadow-[4px_4px_0_0_rgba(15,23,42,1)] transform -rotate-6">
                <ShieldCheck className="w-10 h-10 text-slate-900 fill-current" />
              </div>
              <h3 className="text-4xl font-black tracking-tight text-slate-900">Link Telegram</h3>
              <p className="text-slate-800 font-bold text-lg mt-2">Let's hook up an account!</p>
            </div>
            
            <div className="p-8 space-y-6">
              {loginStep === 1 ? (
                <>
                  <div className="space-y-2">
                    <label className="text-lg font-black text-slate-800">Account Nickname</label>
                    <input type="text" value={lName} onChange={e => setLName(e.target.value)} className="w-full bg-white border-2 border-slate-900 rounded-xl p-3 font-bold focus:outline-none focus:ring-4 focus:ring-amber-400" placeholder="E.g. Captain Bot" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-lg font-black text-slate-800">Phone Number (with code)</label>
                    <input type="tel" value={lPhone} onChange={e => setLPhone(e.target.value)} className="w-full bg-white border-2 border-slate-900 rounded-xl p-3 font-bold font-mono tracking-widest focus:outline-none focus:ring-4 focus:ring-amber-400" placeholder="+91..." />
                  </div>
                  
                  <div className="pt-4 flex flex-col gap-4">
                    <button onClick={handleSendCode} disabled={isLoggingIn} className={`${btnPrimary} w-full text-xl py-4`}>
                       {isLoggingIn ? "Sending SMS... 📱" : "Send Me A Code!"}
                    </button>
                    <button onClick={() => setShowLogin(false)} className="text-slate-500 font-black hover:text-slate-700 underline underline-offset-4 decoration-2">I changed my mind</button>
                  </div>
                </>
              ) : loginStep === 2 ? (
                <>
                  <div className="space-y-2 flex flex-col items-center py-4">
                    <label className="text-3xl font-black text-slate-900 text-center mb-2">Secret Code!</label>
                    <p className="text-lg font-bold text-slate-600 text-center pb-4">Check Telegram on your phone. What's the code?</p>
                    <input type="text" value={lCode} onChange={e => setLCode(e.target.value.trim())} className="w-full max-w-[280px] bg-white text-center tracking-[0.4em] text-4xl font-black focus:outline-none focus:ring-4 focus:ring-amber-400 rounded-2xl border-4 border-slate-900 p-4 shadow-[4px_4px_0_0_rgba(15,23,42,1)]" placeholder="12345" />
                  </div>
                  
                  <div className="pt-4 flex flex-col gap-4">
                    <button onClick={handleSignIn} disabled={isLoggingIn} className={`${btnPrimary} w-full text-xl py-4 bg-emerald-400 text-emerald-900 border-emerald-900 shadow-emerald-700 hover:bg-emerald-300`}>
                       {isLoggingIn ? "Checking... 🧐" : "Boom! Connect! 💥"}
                    </button>
                    <button onClick={() => setLoginStep(1)} className="text-slate-500 font-black hover:text-slate-700 underline underline-offset-4 decoration-2">Go back</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-2 flex flex-col items-center py-4">
                    <label className="text-3xl font-black text-slate-900 text-center mb-2">Password?</label>
                    <p className="text-lg font-bold text-slate-600 text-center pb-4">You have 2FA enabled! Enter your Cloud Password.</p>
                    <input type="password" value={lPassword} onChange={e => setLPassword(e.target.value)} className="w-full max-w-[280px] bg-white text-center text-3xl font-black focus:outline-none focus:ring-4 focus:ring-amber-400 rounded-2xl border-4 border-slate-900 p-4 shadow-[4px_4px_0_0_rgba(15,23,42,1)]" placeholder="••••••••" />
                  </div>
                  
                  <div className="pt-4 flex flex-col gap-4">
                    <button onClick={handleSignIn} disabled={isLoggingIn} className={`${btnPrimary} w-full text-xl py-4 bg-rose-400 text-rose-900 border-rose-900 shadow-rose-700 hover:bg-rose-300`}>
                       {isLoggingIn ? "Unlocking... 🗝️" : "Unlock Account 🔓"}
                    </button>
                    <button onClick={() => setShowLogin(false)} className="text-slate-500 font-black hover:text-slate-700 underline underline-offset-4 decoration-2">Cancel</button>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </div>
      )}

      <Toaster position="top-center" richColors />
    </div>
  );
}
