import { createContext, useContext } from 'react';

export interface DemoControl {
  /** Server läuft mit DEMO_MODE */
  enabled: boolean;
  touring: boolean;
  start: () => Promise<void>;
}

export const DemoContext = createContext<DemoControl>({
  enabled: false,
  touring: false,
  start: () => Promise.resolve(),
});

export const useDemo = (): DemoControl => useContext(DemoContext);
