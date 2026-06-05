import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getTeams } from "../lib/api";
import { AppShell } from "../components/AppShell";
import { Loading, ErrorBlock } from "../components/Loading";

function TeamLogo({ abbrev, name }: { abbrev: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const url = `https://assets.nhle.com/logos/nhl/svg/${abbrev}_light.svg`;

  if (!failed) {
    return (
      <img
        src={url}
        alt={name}
        className="w-12 h-12 object-contain"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <div className="w-12 h-12 rounded-lg bg-rink flex items-center justify-center">
      <span className="text-white font-bold text-xs">{abbrev}</span>
    </div>
  );
}

export function TeamsPage() {
  const teamsQuery = useQuery({
    queryKey: ["teams"],
    queryFn: getTeams,
    staleTime: Infinity,
  });

  return (
    <AppShell>
      <div className="container-app py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-ice-900">NHL Teams</h1>
          <p className="text-sm text-ice-500 mt-1">Browse rosters and player connections by team.</p>
        </div>

        {teamsQuery.isPending && <Loading />}
        {teamsQuery.isError && <ErrorBlock error={teamsQuery.error} />}

        {teamsQuery.data && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {teamsQuery.data.teams
              .filter((t) => t.name)
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((team) => (
                <Link
                  key={team.id}
                  to={`/team/${team.id}`}
                  className="card p-4 flex flex-col items-center gap-2 hover:shadow-md transition-shadow no-underline"
                >
                  <TeamLogo abbrev={team.abbrev} name={team.name} />
                  <span className="text-sm font-medium text-ice-800 text-center leading-tight">
                    {team.name}
                  </span>
                  <span className="chip text-xs">{team.abbrev}</span>
                </Link>
              ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
