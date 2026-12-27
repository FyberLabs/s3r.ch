"use client";

import { RoomInbox } from "./RoomInbox";
import {contactHref} from "@/lib/contact-link";

import { useRoomAuthority } from "./RoomAuthorityProvider";
import { useLayoutEffect, useRef, useState } from "react";
import { RoomTasks } from "./RoomTasks";
import { RoomMedia } from "./RoomMedia";
import { roomMediaText } from "@/lib/room-media";
import { RoomGame } from "./RoomGame";
import { isRoomTaskBody } from "@/lib/room-tasks";
import { roomGameChatText } from "@/lib/room-game";
import type { PresenceEntry } from "@/lib/presence";
import {
  CHAT_BODY_MAX,
  rankChatMessages,
  type ChatMessage,
} from "@/lib/chat";
import { useBrand } from "@/components/brand";
import { useSeeAcl } from "@/components/SeeAclProvider";
import { sessionPrincipal, useIdentitySession } from "@/components/useIdentitySession";
import { panel } from "@/lib/brand-ui";
import { MessageComposer } from "../packages/forum-ui/src";

export function RoomChat({
  roomId,
  messages,
  presence = [],
  onPublicGraph,
  seedWsUp,
  onComposed,
}: {
  roomId: string;
  messages: ChatMessage[];
  presence?: PresenceEntry[];
  onPublicGraph: boolean;
  seedWsUp: boolean;
  onComposed: (message: ChatMessage, putOnGun: boolean) => void;
}) {
  // Legacy room rows have no authenticated author admission. Never project work.
  const { current: roomAuthority } = useRoomAuthority();
  const verified = roomAuthority?.admission.readable(messages, roomId) ?? [];
  const listed = rankChatMessages(verified.filter(row => !isRoomTaskBody(row.body)));
  const { reader } = useBrand();

  return (
    <div className={`mt-6 ${panel}`}>
      <h2 className="text-sm font-semibold text-ink">Live chat</h2>
      <p className="mt-2 text-xs text-ink-muted">
        {onPublicGraph
          ? "Public chat: anyone can read and copy these messages, even without signing in."
          : "New messages stay in this browser until you confirm public sharing here. Sharing publishes retained chat; earlier public copies may remain."}
      </p>
      {listed.length === 0 ? (
        <p className="mt-3 text-xs text-ink-muted">
          No messages yet.
        </p>
      ) : (
        reader === "ai" ? (
          <div className="mt-3 overflow-x-auto">
            <table className="brand-table">
              <thead>
                <tr>
                  <th scope="col">author</th>
                  <th scope="col">body</th>
                  <th scope="col">ts</th>
                </tr>
              </thead>
              <tbody>
                {listed.map((row) => (
                  <tr key={row.id}>
                    <td className="font-data">{shortAuthor(row.author)}{row.actor === "bot" && <span className="ml-2 text-ink-muted">Bot</span>} {contactHref(row.author)&&<a className="underline" href={contactHref(row.author)!}>Message privately</a>}</td>
                    <td className="whitespace-normal">{roomMediaText(roomGameChatText(row.body))}</td>
                    <td className="font-data">
                      {row.ts
                        ? new Date(row.ts * 1000).toISOString().replace(".000Z", "Z")
                        : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {listed.map((row) => (
              <li key={row.id} className="border border-rule bg-ground px-3 py-2">
                <p className="text-sm text-ink">{roomMediaText(roomGameChatText(row.body))}</p>
                <p className="mt-1 text-xs text-ink-muted">
                  {shortAuthor(row.author)}{row.actor === "bot" && <span className="ml-2 text-ink-muted">Bot</span>}
                  {contactHref(row.author)&&<a className="ml-2 underline" href={contactHref(row.author)!}>Message privately</a>}
                  {row.ts
                    ? ` · ${new Date(row.ts * 1000).toISOString().replace(".000Z", "Z")}`
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        )
      )}
      {roomId.startsWith("fixture-") && <RoomInbox room={roomId} />}
      <RoomTasks roomId={roomId} messages={verified} historySize={messages.length} onPublicGraph={onPublicGraph} onComposed={onComposed} />
      <RoomGame roomId={roomId} messages={verified} presence={presence} onPublicGraph={onPublicGraph} seedWsUp={seedWsUp} onComposed={onComposed} />
      <RoomMedia roomId={roomId} messages={verified} onPublicGraph={onPublicGraph} onComposed={onComposed} />
      <ChatCompose roomId={roomId} onPublicGraph={onPublicGraph} onComposed={onComposed} />
    </div>
  );
}

function ChatCompose({
  roomId,
  onPublicGraph,
  onComposed,
}: {
  roomId: string;
  onPublicGraph: boolean;
  onComposed: (message: ChatMessage, putOnGun: boolean) => void;
}) {
  const session = useIdentitySession();
  const { current: roomAuthority } = useRoomAuthority();
  const see = useSeeAcl();
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const principal = session ? sessionPrincipal(session) : undefined;
  const current = useRef({ principal, roomId, roomAuthority });
  current.current = { principal, roomId, roomAuthority };

  if (!session) {
    return (
      <p className="mt-3 text-xs text-ink-muted">
        Sign in to send.
      </p>
    );
  }


  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      if (!roomAuthority) { setMessage("Room access is unavailable."); return; }
      const next = await roomAuthority.admission.compose(roomId, body, roomAuthority.pair);
      if (!mounted.current || current.current.principal !== principal || current.current.roomId !== roomId || current.current.roomAuthority !== roomAuthority) return;
      if (!next || !roomAuthority.admission.valid(next)) {
        setMessage("Could not send. Unlock your identity and check room access."); return;
      }
      onComposed(next, onPublicGraph);
      await see?.persist();
      setBody("");
      setMessage("Sent.");
    } catch { setMessage("Could not send. Check your identity and room access."); } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4">
      <MessageComposer value={body} onChange={setBody} busy={busy} maxLength={CHAT_BODY_MAX}
        placeholder="short message" onSend={() => void submit()} className="" />
      {message ? <p className="mt-3 text-xs text-ink-muted">{message}</p> : null}
    </div>
  );
}

function shortAuthor(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
