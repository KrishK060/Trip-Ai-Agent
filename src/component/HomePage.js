'use client';
import { useState, useRef, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import { parseTripRequest } from '../app/action';
import styles from '../app/page.module.css';
import { Send, Plane } from 'lucide-react';

export default function Home() {
  const [messages, setMessages] = useState([
    { role: 'ai', content: "Hi! Where would you like to go? (e.g., 'Gujarat for 5 days, budget $3000')" }
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [accumulatedContext, setAccumulatedContext] = useState(''); 
  const [userLocation, setUserLocation] = useState(null);

  
  // New State for Session ID
  const [sessionId, setSessionId] = useState('');

  const chatEndRef = useRef(null);

  useEffect(() => {
    if ("geolocation" in navigator) {
  
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude
          });
          console.log("User location:", pos.coords);
        },
        (err) => {
          console.warn("Location permission denied:", err);
          setUserLocation(null);
        }
      );
    }
  }, []);
  

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  // Generate or Retrieve Session ID on Mount
  useEffect(() => {
    let storedSessionId = localStorage.getItem('trip_session_id');
    if (!storedSessionId) {
      storedSessionId = crypto.randomUUID(); // Generates a unique ID
      localStorage.setItem('trip_session_id', storedSessionId);
    }
    setSessionId(storedSessionId);
  }, []);

  useEffect(() => {
    if (!sessionId) return;

    let cancelled = false;

    const fetchPreviousChats = async () => {
      try {
        const res = await fetch(`/api/chat?sessionId=${sessionId}`);
        if (!res.ok) throw new Error('Failed to fetch history');

        const data = await res.json();
        if (cancelled) return;

        if (Array.isArray(data.chats) && data.chats.length) {
          const historyMessages = data.chats.flatMap((entry) => ([
            { role: 'user', content: entry.userText },
            { role: 'ai', content: entry.aiText },
          ]));
          setMessages(historyMessages);
        }
      } catch (error) {
        console.error('Failed to load previous chats', error);
      }
    };

    fetchPreviousChats();

    return () => { cancelled = true; };
  }, [sessionId]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!input.trim()) return;

    // Capture the raw input before clearing it
    const currentInput = input; 

    const newMessages = [...messages, { role: 'user', content: currentInput }];
    setMessages(newMessages);
    setInput('');
    setLoading(true);

    const newContext = accumulatedContext ? `${accumulatedContext}. ${currentInput}` : currentInput;
    setAccumulatedContext(newContext);

    try {
      const parsedData = await parseTripRequest(newContext);

      if (!parsedData.destination || !parsedData.budget || !parsedData.days) {
         setMessages(prev => [...prev, { role: 'ai', content: "I need Destination, Budget, and Days to plan." }]);
         setLoading(false);
         return;
      }

      // Pass the raw user input (currentInput) to the generator
      await generateItinerary(parsedData, currentInput);
    } catch (error) {
      console.error(error);
      setMessages(prev => [...prev, { role: 'ai', content: "Sorry, I couldn't process that." }]);
      setLoading(false);
    }
  };

  // Updated to accept userMessage
  const generateItinerary = async (tripData, userMessage) => {
    setMessages(prev => [...prev, { role: 'ai', content: `Checking flights & hotels for ${tripData.destination}...`, isStreaming: true }]);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
            tripData, 
            sessionId, // Pass the session ID
            userMessage, // Pass the raw text for DB logging
            userLocation
        }),
      });

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let streamText = '';

      // Reset the last message to empty before streaming
      setMessages(prev => {
        const arr = [...prev];
        arr[arr.length - 1] = { role: 'ai', content: '', isStreaming: true };
        return arr;
      });

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n');
        
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            try {
              const data = JSON.parse(line.substring(6));
              streamText += data.text;
              setMessages(prev => {
                const arr = [...prev];
                arr[arr.length - 1] = { role: 'ai', content: streamText, isStreaming: true };
                return arr;
              });
            } catch (e) {}
          }
        }
      }

      setMessages(prev => {
        const arr = [...prev];
        arr[arr.length - 1] = { role: 'ai', content: streamText, isStreaming: false };
        return arr;
      });
      setAccumulatedContext('');

    } catch (err) {
      setMessages(prev => [...prev, { role: 'ai', content: "Error connecting to travel API." }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className={styles.container}>
      <header className={styles.header}>
        <h1 className={styles.title}><Plane /> Trip Planner AI</h1>
      </header>
      {/* ... inside your return statement ... */}

<div className={styles.chatContainer}>
  {messages.map((msg, idx) => (
    <div 
      key={idx} 
      className={`${styles.messageRow} ${msg.role === 'user' ? styles.userRow : styles.aiRow}`}
    >
      <div className={`${styles.bubble} ${msg.role === 'user' ? styles.userBubble : styles.aiBubble}`}>
        
        {/* FIX: Add this wrapper div with your CSS class */}
        <div className={styles.markdownContent}> 
          <ReactMarkdown>{msg.content}</ReactMarkdown>
        </div>

      </div>
    </div>
  ))}
  <div ref={chatEndRef} />
</div>
      <form onSubmit={handleSendMessage} className={styles.inputArea}>
        <input type="text" className={styles.input} placeholder="Ex: Gujarat, $3000, 5 days" value={input} onChange={e => setInput(e.target.value)} disabled={loading} />
        <button type="submit" className={styles.sendButton} disabled={loading}><Send size={20}/></button>
      </form>
    </main>
  );
}