import { ZoomIn, ZoomOut, Maximize2, Home } from "lucide-react";

interface Props {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onHome: () => void;
}

export function GraphControls({ onZoomIn, onZoomOut, onFit, onHome }: Props) {
  return (
    <div className="absolute bottom-6 right-6 flex flex-col gap-1.5">
      {[
        { icon: <ZoomIn className="w-4 h-4" />, title: "Zoom in (+)", action: onZoomIn },
        { icon: <ZoomOut className="w-4 h-4" />, title: "Zoom out (-)", action: onZoomOut },
        { icon: <Maximize2 className="w-4 h-4" />, title: "Fit graph (F)", action: onFit },
        { icon: <Home className="w-4 h-4" />, title: "Reset camera", action: onHome },
      ].map(({ icon, title, action }) => (
        <button
          key={title}
          type="button"
          title={title}
          onClick={action}
          className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/90 border border-ice-200 text-ice-600 hover:text-ice-900 hover:bg-white transition-colors shadow-sm backdrop-blur-sm"
        >
          {icon}
        </button>
      ))}
    </div>
  );
}
