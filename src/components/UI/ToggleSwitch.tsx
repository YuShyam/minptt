export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  testId?: string;
  className?: string;
}

/**
 * Shared accessible toggle switch (`role="switch"`) used across Settings,
 * PostComposerModal, and LoginModal so size, contrast, and motion stay uniform.
 * Calls `e.stopPropagation()` so placing it inside a clickable row never double-toggles.
 */
export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  testId,
  className = '',
}: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      data-testid={testId}
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onChange(!checked);
      }}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-[var(--accent)]' : 'bg-[var(--switch-off)]'
      } ${className}`.trim()}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  );
}
