/** App clock: real time in live mode, the frozen demo clock in DEMO mode. */
let frozen: Date | null = null;
export const setFrozenNow = (d: Date | null) => {
  frozen = d;
};
export const appNow = (): Date => (frozen ? new Date(frozen) : new Date());
