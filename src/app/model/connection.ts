import type { ClientMessage, ServerMessage } from "../../shared/protocol";

const FIRST_WAIT = 500;
const LONGEST_WAIT = 5000;

/** The page's socket to the server, opened again whenever it closes. */
export class Connection {
  private socket: WebSocket | undefined;
  private wait = FIRST_WAIT;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly url: string,
    private readonly onMessage: (message: ServerMessage) => void,
    private readonly onOpenChange: (open: boolean) => void
  ) {}

  open() {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.wait = FIRST_WAIT;
      this.send({ type: "hello", role: "viewer" });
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
      if (!document.hidden && this.socket?.readyState === WebSocket.CLOSED) {
        clearTimeout(this.timer);
        this.open();
      }
    };
  }

  send(message: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }
}

/** The socket's address beside the page's own. */
export function socketUrl(page: Pick<Location, "protocol" | "host"> = window.location): string {
  return `${page.protocol === "https:" ? "wss:" : "ws:"}//${page.host}/ws`;
}
