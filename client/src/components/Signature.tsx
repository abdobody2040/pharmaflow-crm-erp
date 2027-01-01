import { useRef, type PointerEvent } from "react";
import { addPoint, signatureSize } from "@shared/samples";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";

const { width, height } = signatureSize;

function Lines({ strokes }: { strokes: number[][] }) {
  return strokes.map((line, index) => (
    <polyline
      key={index}
      points={line.join(" ")}
      fill="none"
      stroke="currentColor"
      strokeWidth={6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ));
}

export function SignatureImage({
  strokes,
  label,
}: {
  strokes: number[][];
  label: string;
}) {
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      className="w-full max-w-sm rounded-lg border bg-card text-foreground"
    >
      <Lines strokes={strokes} />
    </svg>
  );
}

/** Signed with a finger, a pen or the mouse. */
export function SignaturePad({
  strokes,
  onChange,
}: {
  strokes: number[][];
  onChange: (strokes: number[][]) => void;
}) {
  const { tr } = useLanguage();
  // Several moves can arrive before the next render, so the drawing is kept here too.
  const drawing = useRef<number[][] | null>(null);
  const draw = (event: PointerEvent<SVGSVGElement>, start: boolean) => {
    const box = event.currentTarget.getBoundingClientRect();
    const lines = start ? [...strokes, []] : drawing.current;
    if (!lines) return;
    const next = [
      ...lines.slice(0, -1),
      addPoint(
        lines[lines.length - 1],
        ((event.clientX - box.left) / box.width) * width,
        ((event.clientY - box.top) / box.height) * height
      ),
    ];
    drawing.current = next;
    onChange(next);
  };
  const stop = () => {
    drawing.current = null;
  };
  return (
    <div className="space-y-2">
      <svg
        role="img"
        aria-label={tr("Signature area")}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full max-w-lg cursor-crosshair touch-none rounded-lg border border-input bg-card text-foreground"
        onPointerDown={event => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          draw(event, true);
        }}
        onPointerMove={event => draw(event, false)}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <Lines strokes={strokes} />
      </svg>
      {!!strokes.length && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange([])}
        >
          {tr("Clear signature")}
        </Button>
      )}
    </div>
  );
}
