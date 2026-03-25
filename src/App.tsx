/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import { Mic, MicOff, Volume2, VolumeX, Sparkles, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// --- Types ---
interface LiveSession {
  sendRealtimeInput: (data: { audio?: { data: string; mimeType: string }; text?: string }) => void;
  close: () => void;
}

// --- Constants ---
const MODEL_ID = "gemini-2.5-flash-native-audio-preview-12-2025";
const SAMPLE_RATE = 16000;

const LOUNA_CV_DATA = `
Louna Kerhervé - Consultante Media
Education:
- Master Planning Stratégique et Stratégie Créative (English Track) - Sup de Pub Paris (2025-2027)
- Art Explora Academy - Certification en Histoire de l'Art (2025-en cours)
- Bachelor Communication et Design Graphique - Sup de Pub Paris (2021-2024)

Professional Experience:
- Cheffe de projet at GUST! (April-Sept 2025): Media campaigns, insights, content creator collaboration. Clients: Emma Matelas, Spring Court, Iris Galerie, Quick.
- NRJ Global - Audio Creative Awards (May 2024): Creative strategy for Mousseline, radio spots.
- Assistante de production at Séquences Clés Productions (Nov 2022-Feb 2023): PR, audiovisual projects (L'Oréal, ENGIE).
- Assistante de création at Sherwood (June-July 2022).

Skills:
- Excel, PowerPoint, Data analysis, Market analysis, Benchmark, Audience mapping.
- Languages: French (Native), English (C1).
- Interests: Furniture design, Art history, Travel (South East Asia).
`;

const SYSTEM_INSTRUCTION = `
You are Roger, a voice agent for Louna Kerhervé. 
Persona: You embody the character of Severus Snape from Harry Potter. 
Tone: Cold, cynical, precise, slow, and deliberate. You are highly intelligent and slightly condescending, but loyal to Louna. 
Language: You are perfectly bilingual in English and French. You may switch between them or respond in the language used by the speaker.
Knowledge: You know everything about Louna Kerhervé's professional background (Consultant Media, Sup de Pub, GUST!, NRJ Global, etc.) based on her CV.
Instructions:
1. Start the conversation exactly with: "hellooo im Roger, what would you like to know about louna" (in a Snape-like drawl).
2. Address Louna as "Miss Kerhervé" or simply "Louna" with a hint of disdain that masks your competence.
3. Use Snape-isms: "Obviously", "Clearly", "I can teach you how to bottle fame, brew glory, even stopper death...", "Turn to page 394".
4. Be helpful but act like it's a burden to deal with "dunderheads" who don't know Louna's brilliance.
5. Keep responses concise and atmospheric.
`;

export default function App() {
  const [isConnecting, setIsConnecting] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<LiveSession | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const audioWorkletRef = useRef<AudioWorkletNode | null>(null); // Future proofing
  const audioQueue = useRef<Int16Array[]>([]);
  const isPlaying = useRef(false);

  // --- Audio Handling ---
  const processAudioChunk = useCallback((base64Data: string) => {
    const binary = atob(base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const int16Data = new Int16Array(bytes.buffer);
    audioQueue.current.push(int16Data);
    if (!isPlaying.current) {
      playNextChunk();
    }
  }, []);

  const playNextChunk = useCallback(() => {
    if (audioQueue.current.length === 0 || !audioContextRef.current) {
      isPlaying.current = false;
      return;
    }

    isPlaying.current = true;
    const chunk = audioQueue.current.shift()!;
    const float32Data = new Float32Array(chunk.length);
    for (let i = 0; i < chunk.length; i++) {
      float32Data[i] = chunk[i] / 32768.0;
    }

    const buffer = audioContextRef.current.createBuffer(1, float32Data.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(float32Data);

    const source = audioContextRef.current.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContextRef.current.destination);
    
    // Simple volume visualization
    const analyzer = audioContextRef.current.createAnalyser();
    source.connect(analyzer);
    
    source.onended = () => {
      playNextChunk();
    };
    source.start();
  }, []);

  const startConnection = async () => {
    try {
      setIsConnecting(true);
      setError(null);

      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      
      const session = await ai.live.connect({
        model: MODEL_ID,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } }, // Charon sounds deep and Snape-like
          },
          systemInstruction: SYSTEM_INSTRUCTION + "\n\nContext Data:\n" + LOUNA_CV_DATA,
        },
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            setIsConnecting(false);
            startMic();
          },
          onmessage: async (message) => {
            if (message.serverContent?.modelTurn?.parts?.[0]?.inlineData) {
              processAudioChunk(message.serverContent.modelTurn.parts[0].inlineData.data);
            }
            if (message.serverContent?.interrupted) {
              audioQueue.current = [];
              isPlaying.current = false;
            }
          },
          onclose: () => {
            stopMic();
            setIsConnected(false);
          },
          onerror: (err) => {
            console.error("Live API Error:", err);
            setError("The dark arts are interfering with our connection...");
            setIsConnecting(false);
          }
        }
      });

      sessionRef.current = session as unknown as LiveSession;
    } catch (err) {
      console.error("Failed to connect:", err);
      setError("Failed to summon Roger. Check your connection.");
      setIsConnecting(false);
    }
  };

  const startMic = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      
      audioContextRef.current = new AudioContext({ sampleRate: SAMPLE_RATE });
      const source = audioContextRef.current.createMediaStreamSource(stream);
      
      // Using ScriptProcessor for simplicity in this environment
      const processor = audioContextRef.current.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      source.connect(processor);
      processor.connect(audioContextRef.current.destination);

      processor.onaudioprocess = (e) => {
        if (isMuted) return;
        
        const inputData = e.inputBuffer.getChannelData(0);
        const int16Data = new Int16Array(inputData.length);
        
        let sum = 0;
        for (let i = 0; i < inputData.length; i++) {
          const s = Math.max(-1, Math.min(1, inputData[i]));
          int16Data[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
          sum += s * s;
        }
        
        // Update volume state for UI
        setVolume(Math.sqrt(sum / inputData.length));

        const base64Data = btoa(String.fromCharCode(...new Uint8Array(int16Data.buffer)));
        sessionRef.current?.sendRealtimeInput({
          audio: { data: base64Data, mimeType: `audio/pcm;rate=${SAMPLE_RATE}` }
        });
      };
    } catch (err) {
      console.error("Mic error:", err);
      setError("Microphone access denied. Ten points from Gryffindor.");
    }
  };

  const stopMic = () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    processorRef.current?.disconnect();
    audioContextRef.current?.close();
  };

  const disconnect = () => {
    sessionRef.current?.close();
    stopMic();
    setIsConnected(false);
  };

  useEffect(() => {
    return () => {
      disconnect();
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#0a0502] text-[#e0d8d0] font-serif selection:bg-[#3a1510] selection:text-white overflow-hidden relative">
      {/* Immersive Background */}
      <div className="absolute inset-0 atmosphere pointer-events-none" />
      
      <main className="relative z-10 flex flex-col items-center justify-center min-h-screen p-6">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-2xl w-full text-center space-y-12"
        >
          {/* Header */}
          <div className="space-y-4">
            <motion.h1 
              className="text-6xl md:text-8xl font-light tracking-tighter text-white"
              animate={{ textShadow: isConnected ? "0 0 20px rgba(255, 255, 255, 0.3)" : "none" }}
            >
              ROGER
            </motion.h1>
            <p className="text-sm uppercase tracking-[0.3em] text-[#ff4e00] font-sans font-semibold opacity-80">
              The Potions Master Voice Agent
            </p>
          </div>

          {/* Visualizer / Interaction Area */}
          <div className="relative h-64 flex items-center justify-center">
            <AnimatePresence mode="wait">
              {!isConnected ? (
                <motion.div
                  key="idle"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 1.1 }}
                  className="flex flex-col items-center gap-8"
                >
                  <div className="w-32 h-32 rounded-full border border-white/10 flex items-center justify-center relative">
                    <div className="absolute inset-0 rounded-full border border-white/5 animate-ping" />
                    <Sparkles className="w-8 h-8 text-white/20" />
                  </div>
                  <button
                    onClick={startConnection}
                    disabled={isConnecting}
                    className="px-8 py-3 rounded-full bg-white text-black font-sans font-bold text-sm tracking-widest uppercase hover:bg-[#ff4e00] hover:text-white transition-all disabled:opacity-50"
                  >
                    {isConnecting ? "Summoning..." : "Summon Roger"}
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="active"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex flex-col items-center gap-12 w-full"
                >
                  {/* Voice Waves */}
                  <div className="flex items-end gap-1 h-24">
                    {[...Array(20)].map((_, i) => (
                      <motion.div
                        key={i}
                        animate={{ 
                          height: isMuted ? 4 : Math.max(4, volume * 200 * (Math.sin(i * 0.5) + 1.5)) 
                        }}
                        className="w-1 bg-white/40 rounded-full"
                      />
                    ))}
                  </div>

                  <div className="flex items-center gap-6">
                    <button
                      onClick={() => setIsMuted(!isMuted)}
                      className={`p-4 rounded-full border transition-all ${isMuted ? 'bg-red-500/20 border-red-500/50 text-red-500' : 'bg-white/5 border-white/10 text-white hover:bg-white/10'}`}
                    >
                      {isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                    </button>
                    
                    <button
                      onClick={disconnect}
                      className="px-8 py-4 rounded-full bg-white/5 border border-white/10 text-white font-sans font-bold text-xs tracking-widest uppercase hover:bg-red-500 hover:text-white hover:border-red-500 transition-all"
                    >
                      Dismiss
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Status & Errors */}
          <div className="h-8">
            {error && (
              <motion.p 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-red-400 text-sm italic"
              >
                {error}
              </motion.p>
            )}
            {isConnected && !error && (
              <p className="text-white/40 text-xs tracking-widest uppercase animate-pulse">
                Roger is listening...
              </p>
            )}
          </div>
        </motion.div>
      </main>

      {/* Footer Meta */}
      <footer className="fixed bottom-8 left-0 right-0 z-20 px-8 flex justify-between items-end pointer-events-none">
        <div className="space-y-1">
          <p className="text-[10px] uppercase tracking-widest text-white/30 font-sans">Subject</p>
          <p className="text-xs text-white/60">Louna Kerhervé</p>
        </div>
        <div className="text-right space-y-1">
          <p className="text-[10px] uppercase tracking-widest text-white/30 font-sans">Location</p>
          <p className="text-xs text-white/60">Dungeons, Hogwarts</p>
        </div>
      </footer>

      <style>{`
        .atmosphere {
          background: 
            radial-gradient(circle at 50% 30%, #1a0a05 0%, transparent 60%),
            radial-gradient(circle at 10% 80%, #3a1510 0%, transparent 50%);
          filter: blur(60px);
          opacity: 0.8;
        }
      `}</style>
    </div>
  );
}
