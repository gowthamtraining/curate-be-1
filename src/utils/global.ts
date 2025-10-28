export function formatUptime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${hours}h ${minutes}m ${secs}s`;
}

export function getFormattedTimestamp(): string {
  return new Date().toLocaleString("en-US", {
    timeZone: "UTC",
    dateStyle: "medium",
    timeStyle: "long",
  });
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cleanedText = text.replace(/\s+/g, " ").trim();
  const wordCount = cleanedText.split(/\s+/).length;
  const charCount = cleanedText.length;
  const tokensByWords = wordCount * 1.33;
  const tokensByChars = charCount / 4;
  return Math.round((tokensByWords + tokensByChars) / 2);
}
