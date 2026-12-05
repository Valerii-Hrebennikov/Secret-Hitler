export type Role = "liberal" | "fascist" | "hitler";
export type Party = "liberal" | "fascist";
export type Policy = Party;
export type RoomStatus = "lobby" | "game" | "finished";
export type GamePhase =
  | "lobby"
  | "role-reveal"
  | "nomination"
  | "election"
  | "president-discard"
  | "chancellor-discard"
  | "veto-response"
  | "power-investigate"
  | "power-special-election"
  | "power-execute"
  | "power-policy-peek"
  | "power-continue"
  | "finished";
export type PresidentialPower = "investigate" | "special-election" | "execute" | "policy-peek";

export type PublicPlayer = {
  id: string;
  name: string;
  isHost: boolean;
  connected: boolean;
  isAlive: boolean;
  ready: boolean;
  avatar: string;
  accessory: string;
};

export type PublicRoom = {
  code: string;
  name?: string;
  status: RoomStatus;
  phase: GamePhase;
  hostId: string;
  players: PublicPlayer[];
  presidentId?: string;
  chancellorId?: string;
  proposedChancellorId?: string;
  previousPresidentId?: string;
  lastChancellorId?: string;
  electionTracker: number;
  electionCount: number;
  liberalPolicies: number;
  fascistPolicies: number;
  drawPileCount: number;
  discardPileCount: number;
  discardTop?: Policy;
  lastPolicy?: Policy;
  pendingPower?: PresidentialPower;
  votesCast: number;
  lastElectionVotes?: Array<{ playerId: string; choice: boolean }>;
  winner?: Party;
  winReason?: string;
  message?: string;
};

export type PrivateRoleCard = {
  role: Role;
  party: Party;
  knownPlayers: Array<{ id: string; name: string; role: Role }>;
};

export type PrivateMembershipCard = {
  targetId: string;
  targetName: string;
  party: Party;
  notHitler: boolean;
};
