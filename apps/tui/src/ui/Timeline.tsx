import type { ScrollBoxRenderable } from "@opentui/core";
import { memo, type RefObject } from "react";

import {
  blockElementId,
  buildTimelineBlocks,
  describeWorkItem,
  type TimelineBlock,
  type TurnItem,
  workGroupActive,
} from "./timelineModel.ts";
import { collapsedPlanPreview } from "./PlanPanel.tsx";
import { colors, getSyntaxStyle } from "./theme.ts";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

const UserMessage = memo(function UserMessage(props: {
  readonly text: string;
  readonly attachments: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly freshContext: boolean;
}) {
  return (
    <box
      border={["left"]}
      borderColor={colors.user}
      paddingLeft={1}
      marginTop={1}
      flexDirection="column"
    >
      <text fg={colors.user}>
        <b>You</b>
        {props.freshContext ? <span fg={colors.info}> · fresh session</span> : null}
      </text>
      <text fg={colors.text}>{props.text}</text>
      {props.attachments.length > 0 ? (
        <text fg={colors.accent}>
          {props.attachments.map((attachment) => `[📎 ${attachment.name}]`).join(" ")}
        </text>
      ) : null}
    </box>
  );
});

const AssistantMessage = memo(function AssistantMessage(props: {
  readonly text: string;
  readonly streaming: boolean;
}) {
  return (
    <box marginTop={1} flexDirection="column">
      <markdown
        content={props.text}
        syntaxStyle={getSyntaxStyle()}
        streaming={props.streaming}
        conceal
        fg={colors.text}
      />
    </box>
  );
});

const WorkLineView = memo(function WorkLineView(props: {
  readonly item: TurnItem;
  readonly showDetail: boolean;
  readonly root: string | null;
}) {
  const line = describeWorkItem(props.item, props.root);
  return (
    <box flexDirection="column">
      <text>
        <span fg={line.iconColor}>{line.icon} </span>
        <span fg={colors.muted}>{line.text}</span>
        <span fg={line.suffix.color}>{line.suffix.text}</span>
      </text>
      {props.showDetail && line.detail !== null ? (
        <box paddingLeft={2}>
          <text fg={colors.dim}>{line.detail}</text>
        </box>
      ) : null}
    </box>
  );
});

const WorkGroup = memo(function WorkGroup(props: {
  readonly items: ReadonlyArray<TurnItem>;
  readonly expanded: boolean;
  readonly root: string | null;
}) {
  const active = workGroupActive(props.items);
  const last = props.items.at(-1)!;
  const count = props.items.length;
  if (!props.expanded) {
    return (
      <box marginTop={1} flexDirection="column">
        <text fg={colors.dim}>
          {`▸ ${count} ${count === 1 ? "step" : "steps"}${active ? " · working" : ""}`}
        </text>
        <box paddingLeft={2}>
          <WorkLineView item={last} showDetail={false} root={props.root} />
        </box>
      </box>
    );
  }
  return (
    <box marginTop={1} flexDirection="column">
      <text fg={colors.dim}>{`▾ ${count} ${count === 1 ? "step" : "steps"}`}</text>
      <box paddingLeft={2} flexDirection="column">
        {props.items.map((item) => (
          <WorkLineView key={item.id} item={item} showDetail root={props.root} />
        ))}
      </box>
    </box>
  );
});

function Notice(props: { readonly color: string; readonly text: string }) {
  return (
    <box marginTop={1}>
      <text fg={props.color}>{props.text}</text>
    </box>
  );
}

const ConversationItem = memo(function ConversationItem(props: {
  readonly item: TurnItem;
  readonly expanded: boolean;
}) {
  const item = props.item;
  switch (item.type) {
    case "user_message":
      return (
        <UserMessage
          text={item.text}
          attachments={item.attachments}
          freshContext={item.freshContext === true}
        />
      );
    case "assistant_message":
      return <AssistantMessage text={item.text} streaming={item.streaming} />;
    case "proposed_plan":
      return (
        <box
          marginTop={1}
          border
          borderColor={colors.user}
          title=" Proposed plan "
          {...(item.streaming
            ? {}
            : { bottomTitle: " Alt+P implement or give feedback · Ctrl+E expand " })}
          paddingLeft={1}
          paddingRight={1}
          flexDirection="column"
        >
          <markdown
            content={
              item.streaming || props.expanded ? item.markdown : collapsedPlanPreview(item.markdown)
            }
            syntaxStyle={getSyntaxStyle()}
            streaming={item.streaming}
            conceal
          />
        </box>
      );
    case "todo_list":
      return (
        <box marginTop={1} flexDirection="column">
          <text fg={colors.muted}>Plan</text>
          {item.steps.map((step) => (
            <text key={step.id} fg={step.status === "completed" ? colors.dim : colors.text}>
              {`${step.status === "completed" ? "☑" : step.status === "running" ? "▶" : "☐"} ${step.text}`}
            </text>
          ))}
        </box>
      );
    case "error":
      return <Notice color={colors.danger} text={`✗ ${item.failure.message}`} />;
    case "system_notice":
      return (
        <Notice
          color={
            item.level === "error"
              ? colors.danger
              : item.level === "warning"
                ? colors.warning
                : colors.muted
          }
          text={`ⓘ ${item.message}`}
        />
      );
    case "checkpoint": {
      const files = item.filesTotal?.count ?? item.files.length;
      if (files === 0) return null;
      const additions = item.files.reduce((sum, file) => sum + file.additions, 0);
      const deletions = item.files.reduce((sum, file) => sum + file.deletions, 0);
      return (
        <Notice
          color={colors.dim}
          text={`◇ ${files} ${files === 1 ? "file" : "files"} changed  +${additions} -${deletions}   (Ctrl+D to view diff)`}
        />
      );
    }
    case "compaction":
      return <Notice color={colors.dim} text="⇣ Context compacted" />;
    case "run_interrupt_request":
    case "run_interrupt_result":
      return <Notice color={colors.muted} text={`■ ${item.message}`} />;
    default:
      return (
        <Notice color={colors.dim} text={`• ${item.title ?? item.type.replaceAll("_", " ")}`} />
      );
  }
});

function Block(props: {
  readonly block: TimelineBlock;
  readonly expandWork: boolean;
  readonly root: string | null;
  readonly highlighted: boolean;
}) {
  return (
    <box
      id={blockElementId(props.block.key)}
      flexDirection="column"
      {...(props.highlighted
        ? {
            border: ["right"] as const,
            borderColor: colors.warning,
            backgroundColor: colors.panelFocused,
          }
        : {})}
    >
      {props.block.kind === "work" ? (
        <WorkGroup
          items={props.block.items}
          expanded={props.expandWork || props.highlighted}
          root={props.root}
        />
      ) : (
        <ConversationItem
          item={props.block.item}
          expanded={props.expandWork || props.highlighted}
        />
      )}
    </box>
  );
}

export function Timeline({
  scrollRef,
  ...props
}: {
  readonly visibleTurnItems: OrchestrationV2ThreadProjection["visibleTurnItems"];
  readonly expandWork: boolean;
  readonly workspaceRoot: string | null;
  readonly focused: boolean;
  readonly scrollRef: RefObject<ScrollBoxRenderable | null>;
  readonly footer?: React.ReactNode;
  readonly highlightKey?: string | null;
}) {
  const blocks = buildTimelineBlocks(props.visibleTurnItems);
  return (
    <scrollbox
      ref={scrollRef}
      focused={props.focused}
      stickyScroll
      stickyStart="bottom"
      flexGrow={1}
      paddingLeft={1}
      paddingRight={1}
      viewportCulling
    >
      {blocks.length === 0 ? (
        <text fg={colors.dim}>No messages yet.</text>
      ) : (
        blocks.map((block) => (
          <Block
            key={block.key}
            block={block}
            expandWork={props.expandWork}
            root={props.workspaceRoot}
            highlighted={block.key === props.highlightKey}
          />
        ))
      )}
      {props.footer}
      <box height={1} />
    </scrollbox>
  );
}
