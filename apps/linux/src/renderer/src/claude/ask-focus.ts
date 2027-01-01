// focusRequest lives in main and keeps counting across renderer reloads, so an ask is new only
// when it passes the count main had when this renderer loaded and the last one already taken.
export function isNewAsk(request: number, boot: number | undefined, taken: number): boolean {
  return boot !== undefined && request > Math.max(boot, taken);
}
