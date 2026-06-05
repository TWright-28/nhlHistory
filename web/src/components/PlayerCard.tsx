/**
 * Compact player tile used in search results, edge lists, path steps.
 * Circular headshot, name, position chip. Becomes a router Link
 * to the player's profile when `linkTo` isn't disabled.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import type { PlayerLite } from "../lib/types";

interface Props {
  player: PlayerLite;
  size?: "sm" | "md" | "lg";
  /** If false, renders as a div instead of a Link. */
  linkTo?: boolean;
  /** Optional right-side metadata (e.g. "67 games"). */
  meta?: React.ReactNode;
}

const SIZES = {
  sm: { img: "w-10 h-10", text: "text-sm" },
  md: { img: "w-14 h-14", text: "text-base" },
  lg: { img: "w-20 h-20", text: "text-lg" },
};

export function PlayerCard({ player, size = "md", linkTo = true, meta }: Props) {
  const { img, text } = SIZES[size];
  const content = (
    <>
      <Avatar player={player} className={`${img} flex-shrink-0`} />
      <div className="flex-1 min-w-0">
        <div className={`${text} font-semibold text-ice-900 truncate`}>
          {player.firstName} {player.lastName}
        </div>
        <div className="flex items-center gap-1.5 mt-0.5">
          {player.position && <span className="chip">{player.position}</span>}
          {player.active === false && (
            <span className="chip">retired</span>
          )}
        </div>
      </div>
      {meta && <div className="ml-2 text-right">{meta}</div>}
    </>
  );

  const baseClass =
    "flex items-center gap-3 p-2 rounded-lg transition-colors";
  if (linkTo) {
    return (
      <Link
        to={`/player/${player.id}`}
        className={`${baseClass} hover:bg-ice-100 no-underline`}
      >
        {content}
      </Link>
    );
  }
  return <div className={baseClass}>{content}</div>;
}

/**
 * Circular avatar with the NHL headshot. Falls back to initials on error.
 * Only one of image or initials is in the DOM at a time to prevent the
 * absolutely-positioned initials span from stacking above the image.
 */
export function Avatar({
  player,
  className,
}: {
  player: PlayerLite;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials =
    (player.firstName?.[0] ?? "") + (player.lastName?.[0] ?? "");
  const showImg = !!player.headshotUrl && !imgFailed;

  return (
    <div
      className={`relative rounded-full overflow-hidden bg-ice-200 flex items-center justify-center ${className ?? ""}`}
    >
      {showImg ? (
        <img
          src={player.headshotUrl!}
          alt={`${player.firstName} ${player.lastName}`}
          className="absolute inset-0 w-full h-full object-cover"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className="text-ice-700 font-semibold text-sm">{initials}</span>
      )}
    </div>
  );
}
