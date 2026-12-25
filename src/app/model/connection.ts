import type { ClientMessage, ServerMessage, Shell } from "../../shared/protocol";

const FIRST_WAIT = 500;
const LONGEST_WAIT = 5000;
/** How many bytes one message carries. */
const PART = 1024 * 1024;

/** The page's socket to the server, opened again whenever it closes. */
export class Connection {
  private socket: WebSocket | undefined;
  private wait = FIRST_WAIT;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly url: string,
    private readonly shell: Shell,
    private readonly onMessage: (message: ServerMessage) => void,
    private readonly onOpenChange: (open: boolean) => void
  ) {}

  open() {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.wait = FIRST_WAIT;
      this.send({
        type   : "hello",
        role   : "viewer",
        shell  : this.shell,
        visible: !document.hidden,
      });
      this.onOpenChange(true);
    };
    socket.onmessage = (event) => this.onMessage(JSON.parse(String(event.data)) as ServerMessage);
    socket.onclose = () => {
      this.onOpenChange(false);
      this.timer = setTimeout(() => this.open(), this.wait);
      this.wait = Math.min(this.wait * 1.7, LONGEST_WAIT);
    };
    // a phone's browser drops the socket while it sleeps, so waking tries at once
    document.onvisibilitychange = () => {
      this.send({ type: "visible", visible: !document.hidden });
      if (!document.hidden && this.socket?.readyState === WebSocket.CLOSED) {
        clearTimeout(this.timer);
        this.open();
      }
    };
  }

  /** Sends a message, and then `data` if the message announces any. */
  send(message: ClientMessage, data?: ArrayBuffer) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      for (let at = 0; at < (data?.byteLength ?? 0); at += PART) {
        this.socket.send(data!.slice(at, at + PART));
      }
    }
  }
}

/** The socket's address beside the page's own. */
export function socketUrl(page: Pick<Location, "protocol" | "host"> = window.location): string {
  return `${page.protocol === "https:" ? "wss:" : "ws:"}//${page.host}/ws`;
}
