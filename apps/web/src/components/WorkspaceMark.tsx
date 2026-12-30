/**
 * The ◈ that marks a workspace folder. Drawn, not typed: the glyph comes from a
 * fallback font whose ink sits 1.5px above the line box's middle, so in a row
 * centred by flex it floated over the folder name instead of sitting on it.
 */
export function WorkspaceMark() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M5 .8 9.2 5 5 9.2.8 5Z" fill="none" stroke="currentColor" strokeWidth="1.1" />
      <path d="M5 3.5 6.5 5 5 6.5 3.5 5Z" fill="currentColor" />
    </svg>
  );
}
