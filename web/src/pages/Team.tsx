/**
 * Team profile page: header with logo + name, roster from the most-recent season.
 *
 * URL: /team/:id
 */
import { useState } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { getTeam } from "../lib/api";
import { PlayerCard } from "../components/PlayerCard";
import { Loading, ErrorBlock } from "../components/Loading";
import { AppShell } from "../components/AppShell";

/** NHL CDN team logo. Falls back to a coloured abbrev badge if the img errors. */
function TeamLogo({ abbrev, name }: { abbrev: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const url = `https://assets.nhle.com/logos/nhl/svg/${abbrev}_light.svg`;

  if (!failed) {
    return (
      <img
        src={url}
        alt={name}
        className="w-20 h-20 object-contain"
        onError={() => setFailed(true)}
      />
    );
  }
  // Fallback: coloured square with abbrev
  return (
    <div className="w-20 h-20 rounded-xl bg-rink flex items-center justify-center">
      <span className="text-white font-bold text-lg">{abbrev}</span>
    </div>
  );
}

const POSITION_ORDER: Record<string, number> = {
  C: 1,
  L: 2,
  R: 3,
  D: 4,
  G: 5,
};

export function TeamPage() {
  const { id } = useParams<{ id: string }>();
  const teamId = Number.parseInt(id ?? "", 10);

  const teamQuery = useQuery({
    queryKey: ["team", teamId],
    queryFn: () => getTeam(teamId),
    enabled: !Number.isNaN(teamId),
  });

  if (Number.isNaN(teamId)) {
    return (
      <AppShell>
        <div className="container-app py-10">
          <p className="text-ice-500">Invalid team ID.</p>
        </div>
      </AppShell>
    );
  }

  const team = teamQuery.data?.team;
  const players = teamQuery.data?.players ?? [];

  // Group players by position for a cleaner roster display
  const grouped = players.reduce<Record<string, typeof players>>((acc, p) => {
    const pos = p.position ?? "?";
    (acc[pos] ??= []).push(p);
    return acc;
  }, {});
  const positionGroups = Object.entries(grouped).sort(
    ([a], [b]) => (POSITION_ORDER[a] ?? 99) - (POSITION_ORDER[b] ?? 99),
  );

  const POS_LABELS: Record<string, string> = {
    C: "Centers",
    L: "Left Wings",
    R: "Right Wings",
    D: "Defensemen",
    G: "Goalies",
  };

  return (
    <AppShell>
    <div className="container-app py-6 sm:py-10">
      {teamQuery.isPending && <Loading label="Loading team..." />}
      {teamQuery.error && <ErrorBlock error={teamQuery.error} />}

      {team && (
        <>
          {/* Team header */}
          <div className="card p-6 mb-6 flex items-center gap-5">
            <TeamLogo abbrev={team.abbrev} name={team.name} />
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold text-rink">{team.name}</h1>
              <span className="chip mt-1">{team.abbrev}</span>
            </div>
          </div>

          {/* Roster by position */}
          {positionGroups.length === 0 ? (
            <p className="text-ice-500 text-sm">No roster data available.</p>
          ) : (
            <div className="space-y-6">
              {positionGroups.map(([pos, posPlayers]) => (
                <div key={pos} className="card">
                  <div className="px-4 pt-4 pb-2 border-b border-ice-100">
                    <h2 className="text-sm font-semibold text-ice-600 uppercase tracking-wide">
                      {POS_LABELS[pos] ?? pos}
                    </h2>
                  </div>
                  <div className="divide-y divide-ice-100">
                    {posPlayers.map((p) => (
                      <PlayerCard key={p.id} player={p} size="sm" />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
    </AppShell>
  );
}
