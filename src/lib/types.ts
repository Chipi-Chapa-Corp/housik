export type Member = {
  id: string;
  trip_id: string;
  name: string;
  username: string;
  color: number;
  avatar?: string;
};
export type Tag = { id: string; trip_id: string; name: string; members: string[] };
export type Choice = {
  member_id: string;
  mode: 'share' | 'exclude' | 'full' | 'extra';
  extra: number;
  input_extra?: number | null;
  input_currency?: 'EUR' | 'CZK';
};
export type Expense = {
  id: string;
  trip_id: string;
  title: string;
  original_title?: string;
  image?: string;
  amount: number;
  input_amount?: number | null;
  input_currency?: 'EUR' | 'CZK';
  input_nightly?: number;
  payer_id: string;
  kind: 'rent' | 'product' | 'other';
  tag_id: string | null;
  receipt_id: string | null;
  note: string;
  date: string;
  choices: Choice[];
  tag_ids?: string[];
  member_ids?: string[];
  share_explicit?: number;
};
export type Payment = {
  id: string;
  from_id: string;
  to_id: string;
  amount: number;
  date: string;
  note: string;
  confirmed_at: string | null;
};
export type Balance = {
  id: string;
  spent: number;
  share: number;
  sent: number;
  received: number;
  net: number;
};
export type Transfer = { from: string; to: string; amount: number };
export type ReceiptItem = { title: string; amount: number };
export type PlacePhoto = {
  id: string;
  width: number;
  height: number;
  mime?: string;
  duration?: number | null;
};
export type ViewerItem = {
  src: string;
  mime: string;
  poster?: string;
  name: string;
  width?: number;
  height?: number;
};
export type FoodKind = 'food' | 'other';
/** How many portions of a food someone wants on the trip, whether or not it has a meal yet. */
export type FoodPick = {
  item_id: string;
  member_id: string;
  portions: number;
};
export type ShoppingSubItem = {
  id: string;
  item_id: string;
  title: string;
  amount: number;
  unit: string;
  bought: boolean;
  /** Crossed off without buying it. */
  skipped: boolean;
  bought_by: string | null;
};
/** `none` is for food whose portion is hard to describe. */
export type PlateSize = 'none' | 'bite' | 'small' | 'normal' | 'big';
/** What is saved: empty goes by the recipe, and `unset` has no size whatever the recipe says. */
export type SavedPlate = PlateSize | 'unset' | '';
export type ShoppingItem = {
  id: string;
  list_id: string;
  title: string;
  amount: number;
  unit: string;
  portions: number;
  portion_size: number;
  owner_id: string | null;
  kind: FoodKind;
  /** Whether a portioned item can be placed in the meal table and Anytime. */
  in_table: boolean;
  /** Whether a portioned item counts toward meal portions, weight, and calories. */
  count_as_meal: boolean;
  emoji: string;
  image?: string;
  /** How big one portion is. */
  plate: SavedPlate;
  /** Ingredients are for this many portions. */
  serves: number;
  /** Measured in something that may feed several people, and nobody has said how many. */
  batch: boolean;
  bought: boolean;
  skipped: boolean;
  bought_by: string | null;
  sub_items: ShoppingSubItem[];
};
export type ConsumptionPortion = {
  member_id: string;
  portions: number;
};
export type ConsumptionEntry = {
  id: string;
  slot_id: string;
  item_id: string;
  note: string;
  portions: ConsumptionPortion[];
  total_portions: number;
};
export type ConsumptionSlot = {
  id: string;
  trip_id: string;
  day: string;
  title: string;
  time: string;
  /** Turned off for everyone. Its food waits for another meal. */
  off: boolean;
  entries: ConsumptionEntry[];
};
export type ShoppingList = {
  id: string;
  trip_id: string;
  name: string;
  items: ShoppingItem[];
};
export type ShoppingSection = {
  id: string;
  trip_id: string;
  name: string;
  position: number;
};
export type ShoppingRowSection = {
  row_key: string;
  section_id: string;
};
export type BringItem = {
  id: string;
  trip_id: string;
  member_id: string | null;
  title: string;
  quantity: string;
  done: boolean;
};
export type NoteCardFields = {
  code: { code: string; label: string };
  wifi: { ssid: string; password: string };
  time: { time: string; day: string; label: string };
  phone: { number: string; label: string };
  link: { url: string; label: string };
};
export type NoteFields = NoteCardFields & Record<'text' | 'drawing', Record<string, never>>;
export type NoteKind = keyof NoteFields;
export type NoteContent = {
  [Kind in NoteKind]: { kind: Kind; fields: NoteFields[Kind]; body: string };
}[NoteKind];
export type Note = NoteContent & { id: string; author_id: string };
