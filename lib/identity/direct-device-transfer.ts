import {
  type Binding,
  type Completion,
  type Envelope,
  type IdentityAdapter,
  type Offer,
  type Receiver,
  type Sender,
  type StorageAdapter,
  type Transport,
} from "sea-device-link";
import { publicRelayPayload } from "./device-public";

const maximumOfferLength = 8192;
const maximumEnvelopeLength = 710000;
const maximumCompletionLength = 256;

function parseMessage(text: string, maximum: number): unknown {
  if (text.length === 0 || text.length > maximum) throw new Error("Invalid transfer message");
  return JSON.parse(text);
}

/** The receiver validates the public offer against its exact ephemeral request. */
export async function bindDirectOffer(receiver: Receiver, text: string): Promise<void> {
  const request = receiver.request;
  const offer = parseMessage(text, maximumOfferLength);
  if (!publicRelayPayload("join", offer, request.scope, request.session)) {
    throw new Error("Invalid transfer offer");
  }
  await receiver.bind(offer as Offer);
}

function unavailable(): never {
  throw new Error("Transfer operation is unavailable");
}

/** Each SDK operation sees only the message for its own pairing session. The
 * message is exchanged by the user and lives only in the calling browser. */
function operationTransport(binding: Binding, operations: Partial<Transport>): Transport {
  function check(session: string) {
    if (session !== binding.session) unavailable();
  }
  return {
    async send(session, envelope) {
      check(session);
      return operations.send ? operations.send(session, envelope) : unavailable();
    },
    async receive(session) {
      check(session);
      return operations.receive ? operations.receive(session) : unavailable();
    },
    async complete(session, completion) {
      check(session);
      return operations.complete ? operations.complete(session, completion) : unavailable();
    },
    async completed(session) {
      check(session);
      return operations.completed ? operations.completed(session) : unavailable();
    },
  };
}

export async function sealDirectTransfer(sender: Sender): Promise<string> {
  let ciphertext: string | undefined;
  await sender.send(operationTransport(sender.binding, {
    async send(_session, envelope) {
      ciphertext = JSON.stringify(envelope);
    },
  }));
  return ciphertext ?? unavailable();
}

export async function openDirectTransfer(
  receiver: Receiver,
  ciphertext: string,
  authority: IdentityAdapter,
  storage: StorageAdapter,
): Promise<string> {
  const binding = receiver.binding;
  const envelope = parseMessage(ciphertext, maximumEnvelopeLength);
  if (!publicRelayPayload("send", envelope, binding.scope, binding.session) ||
      (envelope as Envelope).transcript !== binding.transcript) {
    throw new Error("Invalid transfer ciphertext");
  }
  let acknowledgement: string | undefined;
  await receiver.receive(operationTransport(binding, {
    async receive() {
      return envelope as Envelope;
    },
    async complete(_session, completion) {
      acknowledgement = JSON.stringify(completion);
    },
  }), authority, storage);
  return acknowledgement ?? unavailable();
}

/** Export only the completion already saved with the protected keyring. */
export async function readDirectCompletion(binding: Binding, storage: StorageAdapter): Promise<string | null> {
  const completion = await storage.lookup(binding);
  return completion ? JSON.stringify(completion) : null;
}

export async function finishDirectTransfer(sender: Sender, text: string): Promise<void> {
  const binding = sender.binding;
  const completion = parseMessage(text, maximumCompletionLength);
  if (!publicRelayPayload("complete", completion, binding.scope, binding.session) ||
      (completion as Completion).transcript !== binding.transcript) {
    throw new Error("Invalid transfer completion");
  }
  await sender.finish(operationTransport(binding, {
    async completed() {
      return completion as Completion;
    },
  }));
}
