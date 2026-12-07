import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import App from "./App.tsx"

// Follow the system theme (or a data-theme attribute if one is set). shadcn's dark styles key off .dark.
const root = document.documentElement
const media = matchMedia("(prefers-color-scheme: dark)")
const syncTheme = () => root.classList.toggle("dark", root.dataset.theme ? root.dataset.theme === "dark" : media.matches)
syncTheme()
media.addEventListener("change", syncTheme)
new MutationObserver(syncTheme).observe(root, { attributes: true, attributeFilter: ["data-theme"] })

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
