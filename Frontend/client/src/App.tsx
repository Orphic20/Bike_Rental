/* Coastal Utility Atelier: keep the app shell warm, editorial, asymmetric, and utility-first. */
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import Extension from "@/pages/Extension";
import NotFound from "@/pages/NotFound";
import Privacy from "@/pages/Privacy";
import Terms from "@/pages/Terms";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";

function Router() {
  return (
    <Switch>
      <Route path="/" component={Home} />
      <Route path="/extensions/:rentalId" component={Extension} />
      <Route path="/privacy-policy" component={Privacy} />
      <Route path="/privacy-policy/" component={Privacy} />
      <Route path="/terms" component={Terms} />
      <Route path="/terms/" component={Terms} />
      <Route path="/404" component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <AuthProvider>
          <TooltipProvider>
            <a
              className="skip-link"
              href="#main"
              onClick={(event) => {
                // Hash navigation fires popstate, which Home treats as "back to landing".
                event.preventDefault();
                const main = document.getElementById("main");
                main?.setAttribute("tabindex", "-1");
                main?.focus();
              }}
            >
              Skip to content
            </a>
            {/* Lift phone toasts above the bottom tab bar. */}
            <Toaster mobileOffset={{ bottom: "calc(76px + env(safe-area-inset-bottom, 0px))" }} />
            <Router />
          </TooltipProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
