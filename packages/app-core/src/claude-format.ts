// Footer text helpers for the chat pane (Swift: ClaudeFormat in ClaudeChat.swift).

/** A dollar amount: two decimals, or "<$0.01" for a positive amount under a cent. */
export function usd(v: number): string {
  return v < 0.01 && v > 0 ? '<$0.01' : `$${v.toFixed(2)}`;
}

/** A token count: "999", or "31.9k" from a thousand up. */
export function tokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}
