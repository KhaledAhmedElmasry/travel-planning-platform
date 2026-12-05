"use client"

// Toasts (GEN-16 feedback). Yallaway is dark only, so the theme is fixed to
// "dark" (shadcn's default read it from next-themes, which we do not use).
// Toasts auto-dismiss after 4 s and are announced politely to screen readers.
// GEN-16 (responsive): up to 600 px sonner's CSS makes the list `left: 16px; width: 100%`, which ends 16 px
// past the right edge of the screen. For the same media query the list takes the space between its offsets
// and each toast fills it. `!` is needed because sonner injects its CSS outside Tailwind's layers.
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  return (
    <Sonner
      theme="dark"
      className="toaster group [@media(max-width:600px)]:w-auto!"
      duration={4000}
      icons={{
        success: <CircleCheckIcon className="size-4 text-success" />,
        info: <InfoIcon className="size-4 text-info" />,
        warning: <TriangleAlertIcon className="size-4 text-warning" />,
        error: <OctagonXIcon className="size-4 text-error" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast [@media(max-width:600px)]:w-full!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
