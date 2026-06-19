export function HumphreyLauncher({ open, onToggle, label = "Humphrey" }: { open: boolean; onToggle: () => void; label?: string }) {
  return <button type="button" className={`humphrey-launcher${open ? " humphrey-open" : ""}`} aria-expanded={open} onClick={onToggle}>{label}</button>;
}
