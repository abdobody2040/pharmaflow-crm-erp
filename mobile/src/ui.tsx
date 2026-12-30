import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text as NativeText,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
} from "react-native";

export const colors = {
  background: "#fafafa",
  card: "#ffffff",
  text: "#171717",
  muted: "#6b6b6f",
  soft: "#f4f4f5",
  border: "#d9d9dc",
  primary: "#147d66",
  success: "#116a56",
  successSoft: "#eaf5f1",
  warning: "#8a5608",
  warningSoft: "#fbf3e2",
  danger: "#c42b30",
  dangerSoft: "#fcefef",
};

/** Alignment follows the layout direction set on the root view, so none is set here. */
export function Text({
  style,
  size = 15,
  tone = "text",
  bold,
  ...props
}: TextProps & {
  size?: number;
  tone?: keyof typeof colors;
  bold?: boolean;
}) {
  return (
    <NativeText
      {...props}
      style={[
        {
          fontSize: size,
          lineHeight: Math.round(size * 1.55),
          color: colors[tone],
          fontWeight: bold ? "500" : "400",
        },
        style,
      ]}
    />
  );
}

export function Button({
  title,
  onPress,
  kind = "primary",
  disabled,
  busy,
}: {
  title: string;
  onPress: () => void;
  kind?: "primary" | "outline" | "plain" | "danger";
  disabled?: boolean;
  busy?: boolean;
}) {
  const filled = kind === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        filled && { backgroundColor: colors.primary },
        (kind === "outline" || kind === "danger") && {
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.card,
        },
        { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
      ]}
    >
      {busy && (
        <ActivityIndicator
          size="small"
          color={filled ? "#ffffff" : colors.primary}
        />
      )}
      <Text
        bold
        tone={filled ? "card" : kind === "danger" ? "danger" : "primary"}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export const Card = ({ children }: { children: ReactNode }) => (
  <View style={styles.card}>{children}</View>
);

export const Heading = ({ children }: { children: ReactNode }) => (
  <Text bold size={17} accessibilityRole="header">
    {children}
  </Text>
);

export function Field({
  label,
  hint,
  style,
  ...props
}: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text bold>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...props}
        style={[
          styles.input,
          props.multiline && { minHeight: 96, textAlignVertical: "top" },
          style,
        ]}
      />
      {hint && (
        <Text size={13} tone="muted">
          {hint}
        </Text>
      )}
    </View>
  );
}

export function Row({
  title,
  detail,
  badge,
  onPress,
}: {
  title: string;
  detail?: string;
  badge?: ReactNode;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        pressed && { backgroundColor: colors.border },
      ]}
    >
      <View style={{ flex: 1 }}>
        <Text bold>{title}</Text>
        {!!detail && (
          <Text size={13} tone="muted">
            {detail}
          </Text>
        )}
      </View>
      {badge}
    </Pressable>
  );
}

const tones = {
  success: [colors.successSoft, "success"],
  warning: [colors.warningSoft, "warning"],
  danger: [colors.dangerSoft, "danger"],
  neutral: [colors.soft, "muted"],
} as const;
export type Tone = keyof typeof tones;

export function Badge({ text, tone }: { text: string; tone: Tone }) {
  return (
    <View style={[styles.badge, { backgroundColor: tones[tone][0] }]}>
      <Text size={13} tone={tones[tone][1]}>
        {text}
      </Text>
    </View>
  );
}

export function Notice({
  text,
  tone,
  children,
}: {
  text: string;
  tone: Tone;
  children?: ReactNode;
}) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.notice, { backgroundColor: tones[tone][0] }]}
    >
      <View style={{ flex: 1 }}>
        <Text tone={tones[tone][1]}>{text}</Text>
      </View>
      {children}
    </View>
  );
}

export function Chip({
  title,
  selected,
  onPress,
}: {
  title: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.chip,
        selected && {
          backgroundColor: colors.successSoft,
          borderColor: colors.primary,
        },
      ]}
    >
      <Text tone={selected ? "success" : "text"}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: 10,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 12,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.card,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
  },
  row: {
    minHeight: 56,
    borderRadius: 10,
    backgroundColor: colors.soft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  notice: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  chip: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
});
