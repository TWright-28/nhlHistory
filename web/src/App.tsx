/**
 * Top-level app: React Query provider + Router.
 * Three routes: /, /player/:id, /path/:fromId/:toId
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { HomePage } from "./pages/Home";
import { PlayerPage } from "./pages/Player";
import { PathPage } from "./pages/Path";
import { LeaderboardsPage } from "./pages/Leaderboards";
import { TeamPage } from "./pages/Team";
import { TeamsPage } from "./pages/Teams";
import { GraphExplorerPage } from "./pages/GraphExplorer";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Data is mostly static for our use case - long stale time.
      staleTime: 60_000 * 5, // 5 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/player/:id" element={<PlayerPage />} />
          <Route path="/path/:fromId/:toId" element={<PathPage />} />
          <Route path="/leaderboards" element={<LeaderboardsPage />} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/team/:id" element={<TeamPage />} />
          <Route path="/explore" element={<GraphExplorerPage />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
