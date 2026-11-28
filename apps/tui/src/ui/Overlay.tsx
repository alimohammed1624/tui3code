import { useTerminalDimensions } from "@opentui/react";
import type { ReactNode } from "react";

import { colors } from "./theme.ts";

/** A centered modal panel drawn above the layout. */
export function Overlay(props: {
  readonly title: string;
  readonly width?: number | `${number}%`;
  readonly height?: number | `${number}%`;
  readonly footer?: string;
  readonly children: ReactNode;
}) {
  const { width, height } = useTerminalDimensions();
  const boxWidth =
    typeof props.width === "number" ? Math.min(props.width, width - 4) : (props.width ?? "70%");
  const boxHeight =
    typeof props.height === "number" ? Math.min(props.height, height - 2) : (props.height ?? "70%");
  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      zIndex={100}
      alignItems="center"
      justifyContent="center"
    >
      <box
        width={boxWidth}
        height={boxHeight}
        border
        borderStyle="rounded"
        borderColor={colors.borderFocused}
        backgroundColor={colors.panel}
        title={` ${props.title} `}
        flexDirection="column"
        paddingLeft={1}
        paddingRight={1}
      >
        <box flexGrow={1} flexDirection="column">
          {props.children}
        </box>
        {props.footer ? <text fg={colors.dim}>{props.footer}</text> : null}
      </box>
    </box>
  );
}
