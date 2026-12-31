import { ReactRenderer } from "@tiptap/react";
import type { SuggestionOptions } from "@tiptap/suggestion";

import { paddockFontVariables } from "@/components/paddock/paddock-fonts";

import { placeSlashMenu } from "../../lib/slash-menu-position";
import {
    SlashMenuList,
    type CommandItem,
    type SlashMenuListRef,
} from "./slash-menu-list";

function positionPopup(popup: HTMLElement, caret: DOMRect): void {
    const visible = window.visualViewport;
    const placement = placeSlashMenu(caret, {
        top: visible?.offsetTop ?? 0,
        width: document.documentElement.clientWidth,
        height: visible?.height ?? window.innerHeight,
    });

    popup.style.left = `${placement.left + window.scrollX}px`;
    popup.style.top = `${placement.edge + window.scrollY}px`;
    // Hung from its bottom edge, a menu above the line stays next to it as
    // typing filters the list.
    popup.style.transform =
        placement.side === "above" ? "translateY(-100%)" : "";
    popup.style.setProperty(
        "--slash-menu-max-height",
        `${placement.maxHeight}px`,
    );
}

/**
 * Draws the slash menu for Tiptap's suggestion plugin, on `<body>`.
 *
 * The plugin counts as active for as long as the caret is in the "/" text, so
 * Escape is remembered here: the menu stays closed, and keys go back to the
 * editor, until a new "/" starts another one.
 */
export const createSlashMenuRenderer: NonNullable<
    SuggestionOptions<CommandItem>["render"]
> = () => {
    let component: ReactRenderer<SlashMenuListRef> | null = null;
    let popup: HTMLDivElement | null = null;

    const close = () => {
        try {
            component?.destroy();
        } catch (error) {
            console.warn("[SlashCommand] Error destroying component:", error);
        }
        popup?.remove();
        component = null;
        popup = null;
    };

    return {
        onStart: (props) => {
            close();
            component = new ReactRenderer(SlashMenuList, {
                props,
                editor: props.editor,
            });

            popup = document.createElement("div");
            popup.dataset.testid = "slash-menu";
            // Mounted on <body>, outside <PaddockRoot>, so it carries the
            // Paddock scope and fonts itself.
            popup.className = `paddock-root ${paddockFontVariables}`;
            popup.style.background = "transparent";
            popup.style.position = "absolute";
            popup.style.zIndex = "9999";
            popup.appendChild(component.element);
            document.body.appendChild(popup);

            const caret = props.clientRect?.();
            if (caret) positionPopup(popup, caret);
        },

        onUpdate: (props) => {
            if (!popup) return;
            component?.updateProps(props);
            const caret = props.clientRect?.();
            if (caret) positionPopup(popup, caret);
        },

        onKeyDown: (props) => {
            if (!popup) return false;
            if (props.event.key === "Escape") {
                close();
                return true;
            }
            return component?.ref?.onKeyDown(props) ?? false;
        },

        onExit: close,
    };
};
