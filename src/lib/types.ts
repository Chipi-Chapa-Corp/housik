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
export type ShoppingChoiceMode = 'exclude' | 'full';
export type ShoppingChoice = {
  member_id: string;
  mode: ShoppingChoiceMode;
};
export type ShoppingPortion = {
  member_id: string;
  amount: number;
};
export type ShoppingSubItem = {
  id: string;
  item_id: string;
  title: string;
  amount: number;
  unit: string;
  bought: boolean;
};
export type ShoppingItem = {
  id: string;
  list_id: string;
  title: string;
  amount: number;
  unit: string;
  bought: boolean;
  choices: ShoppingChoice[];
  portions: ShoppingPortion[];
  sub_items: ShoppingSubItem[];
};
export type ShoppingList = {
  id: string;
  trip_id: string;
  name: string;
  items: ShoppingItem[];
};
export type BringItem = {
  id: string;
  trip_id: string;
  member_id: string | null;
  title: string;
  quantity: string;
  done: boolean;
};
