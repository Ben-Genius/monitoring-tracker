/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ["class"],
  content: [
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
  ],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "#2563eb",
          hover: "#1d4ed8",
          light: "#3b82f6",
          subtle: "#eff6ff",
          foreground: "#ffffff",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        success: {
          DEFAULT: "#10b981",
          light: "#d1fae5",
        },
        warning: {
          DEFAULT: "#f59e0b",
          light: "#fef3c7",
        },
        error: {
          DEFAULT: "#ef4444",
          light: "#fee2e2",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // Commit design tokens (Oct 2026 redesign)
        ink: { DEFAULT: "#17202B", muted: "#55606C", faint: "#5F6B7A" },
        paper: "#F4F6F8",
        surface: "#FFFFFF",
        line: { DEFAULT: "#DDE2E7", strong: "#C7CED6" },
        todo: "#6B7684",
        progress: "#1F5FD1",
        blocked: "#B83A24",
        done: "#1F7A4D",
        // Brief attention split (emphasis palette, checked with the dataviz validator in light and dark).
        attn: {
          urgent: "#B83A24", "urgent-dark": "#F08C78",
          blocked: "#E0866F", "blocked-dark": "#B9513E",
          stuck: "#475569", "stuck-dark": "#94A3B8",
          overdue: "#A9B4C2", "overdue-dark": "#475569",
        },
        macwest: "#8B0000",
        cypress: "#006837",
        northbrook: "#1E3A8A",
        // Follows the selected company's brand colour (useCompanyBrandColour). Default Commit orange.
        brand: { DEFAULT: "rgb(var(--brand) / <alpha-value>)", foreground: "rgb(var(--brand-foreground) / <alpha-value>)" },
        tracker: "#F58220",
        blend: "#F58220",
        talking: "#94a3b8",
        yetToStart: "#fbbf24",
        inProgress: "#3b82f6",
        blocker: "#ef4444",
        completed: "#10b981",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        pill: "980px",
      },
      fontFamily: {
        sans: ['"Public Sans"', '-apple-system', 'BlinkMacSystemFont', '"Helvetica Neue"', 'sans-serif'],
      },
      boxShadow: {
        sheet: "0 24px 64px -12px rgba(23, 32, 43, 0.35)",
        pop: "0 12px 32px -8px rgba(23, 32, 43, 0.22)",
        lift: "0 6px 18px -6px rgba(23, 32, 43, 0.18)",
        // Resting elevation for cards: a hairline plus a soft drop, so cards lift off the paper background.
        card: "0 1px 2px rgba(23, 32, 43, 0.05), 0 8px 24px -12px rgba(23, 32, 43, 0.12)",
      },
      transitionTimingFunction: {
        'apple': 'cubic-bezier(0.25, 0.1, 0.25, 1)',
        'spring': 'cubic-bezier(0.34, 1.56, 0.64, 1)',
        'spring-gentle': 'cubic-bezier(0.34, 1.3, 0.64, 1)',
        'snappy': 'cubic-bezier(0.4, 0, 0.2, 1)',
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "spring-up": {
          "0%": { transform: "translateY(16px) scale(0.97)", opacity: "0" },
          "100%": { transform: "translateY(0) scale(1)", opacity: "1" },
        },
        "fade-scale-in": {
          "0%": { opacity: "0", transform: "scale(0.95)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        "slide-up": {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "haptic-tap": {
          "0%, 100%": { transform: "scale(1)" },
          "50%": { transform: "scale(0.96)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "spring-up": "spring-up 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)",
        "fade-scale-in": "fade-scale-in 0.4s cubic-bezier(0.25, 0.1, 0.25, 1)",
        "fade-in": "fade-in 0.3s ease",
        "slide-up": "slide-up 0.5s cubic-bezier(0.25, 0.1, 0.25, 1)",
        "haptic-tap": "haptic-tap 0.1s ease",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}
