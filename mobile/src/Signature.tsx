import { useMemo, useRef, useState } from "react";
import { PanResponder, View, type GestureResponderEvent } from "react-native";
import { addPoint, signatureSize } from "../../shared/samples";
import { useLanguage } from "./i18n";
import { Button, colors } from "./ui";

const PEN = 3;

/** One piece of a line, drawn as a thin turned box so no drawing package is needed. */
function Piece({ from, to }: { from: number[]; to: number[] }) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dx, dy) + PEN;
  return (
    <View
      style={{
        position: "absolute",
        left: (from[0] + to[0] - length) / 2,
        top: (from[1] + to[1] - PEN) / 2,
        width: length,
        height: PEN,
        borderRadius: PEN / 2,
        backgroundColor: colors.text,
        transform: [{ rotate: `${Math.atan2(dy, dx)}rad` }],
      }}
    />
  );
}

function Line({ points, scale }: { points: number[]; scale: number }) {
  const pieces = [];
  for (let index = 2; index < points.length; index += 2)
    pieces.push(
      <Piece
        key={index}
        from={[points[index - 2] * scale, points[index - 1] * scale]}
        to={[points[index] * scale, points[index + 1] * scale]}
      />
    );
  return pieces;
}

export function SignaturePad({
  strokes,
  onChange,
}: {
  strokes: number[][];
  onChange: (strokes: number[][]) => void;
}) {
  const { t } = useLanguage();
  const [width, setWidth] = useState(0);
  const scale = width / signatureSize.width;
  // The touch handlers are made once, so they read the newest values from here.
  const latest = useRef({ strokes, onChange, scale });
  latest.current = { strokes, onChange, scale };
  const touch = useMemo(() => {
    let drawing: number[][] = [];
    const draw = ({ nativeEvent }: GestureResponderEvent) => {
      const { scale, onChange } = latest.current;
      if (!scale) return;
      const line = addPoint(
        drawing[drawing.length - 1],
        nativeEvent.locationX / scale,
        nativeEvent.locationY / scale
      );
      drawing = [...drawing.slice(0, -1), line];
      onChange(drawing);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      // The page must not scroll away under the doctor's finger.
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: event => {
        drawing = [...latest.current.strokes, []];
        draw(event);
      },
      onPanResponderMove: draw,
    });
  }, []);
  return (
    <View style={{ gap: 8 }}>
      <View
        {...touch.panHandlers}
        accessibilityLabel={t("signHere")}
        onLayout={event => setWidth(event.nativeEvent.layout.width)}
        style={{
          aspectRatio: signatureSize.width / signatureSize.height,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 10,
          backgroundColor: colors.card,
          overflow: "hidden",
          direction: "ltr",
        }}
      >
        {/* Touches report their place inside the element they hit, so the lines take none. */}
        <View style={{ flex: 1, pointerEvents: "none" }}>
          {strokes.map((points, index) => (
            <Line key={index} points={points} scale={scale} />
          ))}
        </View>
      </View>
      {!!strokes.length && (
        <Button
          kind="plain"
          title={t("clearSignature")}
          onPress={() => onChange([])}
        />
      )}
    </View>
  );
}
