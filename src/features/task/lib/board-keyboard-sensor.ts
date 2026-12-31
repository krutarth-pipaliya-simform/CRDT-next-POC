import {
    KeyboardSensor,
    type KeyboardSensorOptions,
    type KeyboardSensorProps,
} from "@dnd-kit/core";

const ARROWS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

/** Frames without a change after which the board counts as drawn. */
const SETTLED_FRAMES = 2;

/** Never hold a key longer than this, even if the board keeps changing. */
const MAX_WAIT_MS = 500;

/**
 * dnd-kit's keyboard sensor, one key at a time.
 *
 * The original works out each move from the board as last drawn. A key pressed
 * before the previous one has been drawn starts from the old place, so the
 * step is lost, and a quick Space drops the card where it was before. Here a
 * key waits until the board stands still, and is then sent again; keys keep
 * their order. Escape never waits. Auto-repeat of a held key is skipped
 * meanwhile, or the card would go on moving after the key is released.
 */
export class BoardKeyboardSensor extends KeyboardSensor {
    constructor(props: KeyboardSensorProps) {
        const queue = new KeyQueue(props);
        super({
            ...props,
            onEnd: () => {
                queue.stop();
                props.onEnd();
            },
            onCancel: () => {
                queue.stop();
                props.onCancel();
            },
        });
        // Picking the card up has to be drawn first, too.
        queue.start();
    }
}

class KeyQueue {
    private readonly document: Document;
    private readonly held: KeyboardEvent[] = [];
    private readonly codes: readonly string[];
    private replaying = false;
    private frame: number | null = null;

    constructor(private readonly props: KeyboardSensorProps) {
        const { keyboardCodes }: KeyboardSensorOptions = props.options;
        this.codes = [
            ...ARROWS,
            ...(keyboardCodes?.end ?? ["Space", "Enter"]).map(String),
        ];
        const { target } = props.event;
        this.document =
            (target instanceof Node && target.ownerDocument) || document;
    }

    start(): void {
        this.document.addEventListener("keydown", this.handleKey, true);
        this.waitForBoard();
    }

    stop(): void {
        this.document.removeEventListener("keydown", this.handleKey, true);
        if (this.frame !== null) cancelAnimationFrame(this.frame);
        this.frame = null;
        this.held.length = 0;
    }

    private readonly handleKey = (event: KeyboardEvent): void => {
        if (!this.codes.includes(event.code)) return;
        if (this.replaying || this.frame === null) {
            // Goes on to dnd-kit, which acts on it now.
            this.waitForBoard();
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat) this.held.push(event);
    };

    private waitForBoard(): void {
        const { context } = this.props;
        const deadline = performance.now() + MAX_WAIT_MS;
        let seen = context.current;
        let still = 0;

        const check = () => {
            // dnd-kit replaces this object whenever anything about the drag
            // changes, scrolling included.
            const isDrawn = context.current.collisionRect !== null;
            still = isDrawn && context.current === seen ? still + 1 : 0;
            seen = context.current;
            if (still < SETTLED_FRAMES && performance.now() < deadline) {
                this.frame = requestAnimationFrame(check);
                return;
            }
            this.frame = null;
            const next = this.held.shift();
            if (next) this.replay(next);
        };
        this.frame = requestAnimationFrame(check);
    }

    private replay({ code, key, target }: KeyboardEvent): void {
        const copy = new KeyboardEvent("keydown", {
            code,
            key,
            bubbles: true,
            cancelable: true,
        });
        // The card is a new element once it has moved to another column.
        const at =
            target instanceof Node && target.isConnected
                ? target
                : this.document.body;
        this.replaying = true;
        at.dispatchEvent(copy);
        this.replaying = false;
    }
}
