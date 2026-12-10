export type AgentPipelineStep = 'idle' | 'analyze' | 'retrieve' | 'match' | 'verify';

export interface AgentActivityEvent {
  step: AgentPipelineStep;
  message: string;
  at: string;
  completed?: boolean;
}

type Listener = (event: AgentActivityEvent) => void;

const listeners = new Set<Listener>();

export function emitAgentActivity(
  step: AgentPipelineStep,
  message: string,
  completed = false
): void {
  const evt: AgentActivityEvent = {
    step,
    message,
    at: new Date().toISOString(),
    completed,
  };
  for (const listener of listeners) {
    try {
      listener(evt);
    } catch {
      // Non-blocking observer error
    }
  }
}

export function subscribeAgentActivity(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
