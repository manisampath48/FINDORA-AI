import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { subscribeAgentActivity, type AgentPipelineStep } from '../lib/agentBus';
import { fetchServiceHealth } from '../lib/apiClient';

interface StoredAgentMeta {
  lastRunAt: string | null;
  lastStep: AgentPipelineStep;
  lastMessage: string;
}

const STORAGE_KEY = 'findora_detective_agent_state';

function readStoredMeta(): StoredAgentMeta {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAgentMeta>;
      return {
        lastRunAt: typeof parsed.lastRunAt === 'string' ? parsed.lastRunAt : null,
        lastStep:
          parsed.lastStep === 'analyze' ||
          parsed.lastStep === 'retrieve' ||
          parsed.lastStep === 'match' ||
          parsed.lastStep === 'verify'
            ? parsed.lastStep
            : 'idle',
        lastMessage: typeof parsed.lastMessage === 'string' ? parsed.lastMessage : '',
      };
    }
  } catch {
    // Ignore storage errors
  }
  return { lastRunAt: null, lastStep: 'idle', lastMessage: '' };
}

interface DetectiveAgentContextValue {
  currentStep: AgentPipelineStep;
  isActive: boolean;
  lastRunAt: string | null;
  lastMessage: string;
  geminiConnected: boolean | null;
  syncFromRealTimestamps: (latestIso: string | null, geminiReady?: boolean) => void;
}

const DetectiveAgentContext = createContext<DetectiveAgentContextValue>({
  currentStep: 'idle',
  isActive: false,
  lastRunAt: null,
  lastMessage: '',
  geminiConnected: null,
  syncFromRealTimestamps: () => {},
});

export const DetectiveAgentProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = readStoredMeta();
  const [currentStep, setCurrentStep] = useState<AgentPipelineStep>(initial.lastStep);
  const [isActive, setIsActive] = useState(false);
  const [lastRunAt, setLastRunAt] = useState<string | null>(initial.lastRunAt);
  const [lastMessage, setLastMessage] = useState(initial.lastMessage);
  const [geminiConnected, setGeminiConnected] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    fetchServiceHealth()
      .then((h) => {
        if (mounted) setGeminiConnected(h.geminiConfigured);
      })
      .catch(() => {
        if (mounted) setGeminiConnected(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    return subscribeAgentActivity((evt) => {
      setCurrentStep(evt.step);
      setIsActive(!evt.completed && evt.step !== 'idle');
      setLastRunAt(evt.at);
      setLastMessage(evt.message);
      try {
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            lastRunAt: evt.at,
            lastStep: evt.step,
            lastMessage: evt.message,
          } satisfies StoredAgentMeta)
        );
      } catch {
        // Ignore storage errors
      }
    });
  }, []);

  const syncFromRealTimestamps = useCallback((latestIso: string | null, geminiReady?: boolean) => {
    if (typeof geminiReady === 'boolean') {
      setGeminiConnected(geminiReady);
    }
    if (latestIso) {
      setLastRunAt((prev) => {
        if (!prev) return latestIso;
        return Date.parse(latestIso) > Date.parse(prev) ? latestIso : prev;
      });
    }
  }, []);

  const value = useMemo<DetectiveAgentContextValue>(
    () => ({
      currentStep,
      isActive,
      lastRunAt,
      lastMessage,
      geminiConnected,
      syncFromRealTimestamps,
    }),
    [currentStep, isActive, lastRunAt, lastMessage, geminiConnected, syncFromRealTimestamps]
  );

  return <DetectiveAgentContext.Provider value={value}>{children}</DetectiveAgentContext.Provider>;
};

export function useDetectiveAgent(): DetectiveAgentContextValue {
  return useContext(DetectiveAgentContext);
}
