import { Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTheme } from './ThemeProvider'

export type ThemeToggleVariant = 'sidebar' | 'header' | 'icon'

export function ThemeToggle({
  variant = 'sidebar',
}: {
  variant?: ThemeToggleVariant
}) {
  const { theme, toggleTheme } = useTheme()
  const isDark = theme === 'dark'
  const label = isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'

  if (variant === 'sidebar') {
    return (
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={label}
        aria-pressed={isDark}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-sidebar-foreground/80 transition-colors duration-150 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sidebar-foreground"
      >
        {isDark ? (
          <Sun className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <Moon className="size-4 shrink-0" aria-hidden="true" />
        )}
        <span>{isDark ? 'Modo claro' : 'Modo oscuro'}</span>
      </button>
    )
  }

  if (variant === 'header') {
    return (
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        onClick={toggleTheme}
        aria-label={label}
        aria-pressed={isDark}
        className="border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-sidebar-foreground/60"
      >
        {isDark ? (
          <Sun className="size-4" aria-hidden="true" />
        ) : (
          <Moon className="size-4" aria-hidden="true" />
        )}
      </Button>
    )
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={isDark}
    >
      {isDark ? (
        <>
          <Sun className="size-4" aria-hidden="true" />
          <span>Modo claro</span>
        </>
      ) : (
        <>
          <Moon className="size-4" aria-hidden="true" />
          <span>Modo oscuro</span>
        </>
      )}
    </Button>
  )
}
