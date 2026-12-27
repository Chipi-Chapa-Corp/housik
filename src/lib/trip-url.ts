export const TRIP_TABS = [
  'home',
  'lists',
  'polls',
  'expenses',
  'people',
  'receipts',
  'settle'
] as const;
export type TripTab = (typeof TRIP_TABS)[number];

export const EXPENSE_FILTERS = ['all', 'rent', 'product', 'other'] as const;
export type ExpenseFilter = (typeof EXPENSE_FILTERS)[number];

export const LIST_MODES = ['buy', 'consumption', 'bring'] as const;
export type ListMode = (typeof LIST_MODES)[number];

export const BRING_FILTERS = ['all', 'mine', 'unassigned'] as const;
export type BringFilter = (typeof BRING_FILTERS)[number];

export const TRIP_MODALS = ['', 'settings', 'invite', 'tags'] as const;
export type TripModal = (typeof TRIP_MODALS)[number];

export type ShoppingItemView = '' | 'edit';

export type TripRouteState = {
  tab: TripTab;
  photo: string;
  note: string;
  mode: ListMode;
  list: string;
  hideBought: boolean;
  item: string;
  itemView: ShoppingItemView;
  bringFilter: BringFilter;
  bring: string;
  bringEdit: boolean;
  poll: string;
  filter: ExpenseFilter;
  grouped: boolean;
  search: string;
  expense: string;
  receipt: string;
  receiptImage: boolean;
  person: string;
  payment: string;
  modal: TripModal;
};

export type SearchParamsLike = Pick<URLSearchParams, 'get'>;

const TAB_SET = new Set<string>(TRIP_TABS);
const EXPENSE_FILTER_SET = new Set<string>(EXPENSE_FILTERS);
const LIST_MODE_SET = new Set<string>(LIST_MODES);
const BRING_FILTER_SET = new Set<string>(BRING_FILTERS);
const MODAL_SET = new Set<string>(TRIP_MODALS);

export const DEFAULT_TRIP_ROUTE: TripRouteState = {
  tab: 'home',
  photo: '',
  note: '',
  mode: 'buy',
  list: 'all',
  hideBought: false,
  item: '',
  itemView: '',
  bringFilter: 'all',
  bring: '',
  bringEdit: false,
  poll: '',
  filter: 'all',
  grouped: false,
  search: '',
  expense: '',
  receipt: '',
  receiptImage: false,
  person: '',
  payment: '',
  modal: ''
};

function cleanId(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function inferTab(raw: Partial<TripRouteState>): TripTab {
  if (raw.tab && TAB_SET.has(raw.tab)) return raw.tab;
  if (
    raw.mode === 'bring' ||
    raw.mode === 'consumption' ||
    (raw.list && raw.list !== 'all') ||
    raw.item ||
    raw.hideBought ||
    (raw.bringFilter && raw.bringFilter !== 'all') ||
    raw.bring
  )
    return 'lists';
  if (raw.poll) return 'polls';
  if (raw.receipt) return 'receipts';
  if (raw.expense || (raw.filter && raw.filter !== 'all') || raw.grouped || raw.search)
    return 'expenses';
  if (raw.payment) return 'settle';
  if (raw.person) return 'people';
  if (raw.modal === 'invite') return 'people';
  if (raw.modal === 'tags') return 'expenses';
  return 'home';
}

export function normalizeTripRoute(input: Partial<TripRouteState>): TripRouteState {
  const tab = inferTab(input);
  const photo = tab === 'home' ? cleanId(input.photo) : '';
  const modal: TripModal =
    input.modal && MODAL_SET.has(input.modal) ? (input.modal as TripModal) : '';

  if (tab === 'home') {
    const homeModal = !photo && modal === 'settings' ? 'settings' : '';
    return {
      ...DEFAULT_TRIP_ROUTE,
      tab,
      photo,
      note: photo || homeModal ? '' : cleanId(input.note),
      modal: homeModal
    };
  }

  if (tab === 'lists') {
    const mode: ListMode =
      input.mode === 'bring' ? 'bring' : input.mode === 'consumption' ? 'consumption' : 'buy';
    if (mode === 'consumption') {
      return {
        ...DEFAULT_TRIP_ROUTE,
        tab,
        mode
      };
    }
    if (mode === 'buy') {
      const list = cleanId(input.list) || 'all';
      const item = cleanId(input.item);
      const itemView: ShoppingItemView = item && input.itemView === 'edit' ? 'edit' : '';
      return {
        ...DEFAULT_TRIP_ROUTE,
        tab,
        mode,
        list,
        hideBought: Boolean(input.hideBought),
        item,
        itemView
      };
    }
    const bringFilter: BringFilter =
      input.bringFilter && BRING_FILTER_SET.has(input.bringFilter) ? input.bringFilter : 'all';
    const bring = cleanId(input.bring);
    const person = cleanId(input.person);
    return {
      ...DEFAULT_TRIP_ROUTE,
      tab,
      mode,
      bringFilter,
      bring,
      bringEdit: Boolean(bring && input.bringEdit),
      person
    };
  }

  if (tab === 'polls') return { ...DEFAULT_TRIP_ROUTE, tab, poll: cleanId(input.poll) };

  if (tab === 'expenses') {
    const filter: ExpenseFilter =
      input.filter && EXPENSE_FILTER_SET.has(input.filter) ? input.filter : 'all';
    const grouped = Boolean(input.grouped);
    const search = input.search ?? '';
    const receipt = cleanId(input.receipt);
    const expense = cleanId(input.expense);
    const receiptImage = Boolean((receipt || expense) && input.receiptImage);
    return {
      ...DEFAULT_TRIP_ROUTE,
      tab,
      filter,
      grouped,
      search,
      receipt,
      expense,
      receiptImage,
      modal: !receipt && !expense && modal === 'tags' ? 'tags' : ''
    };
  }

  if (tab === 'people') {
    const person = cleanId(input.person);
    return {
      ...DEFAULT_TRIP_ROUTE,
      tab,
      person,
      modal: !person && modal === 'invite' ? 'invite' : ''
    };
  }

  if (tab === 'receipts') {
    const receipt = cleanId(input.receipt);
    const expense = receipt ? cleanId(input.expense) : '';
    const receiptImage = Boolean(receipt && input.receiptImage);
    return {
      ...DEFAULT_TRIP_ROUTE,
      tab,
      receipt,
      expense,
      receiptImage
    };
  }

  return {
    ...DEFAULT_TRIP_ROUTE,
    tab: 'settle',
    payment: cleanId(input.payment)
  };
}

export function parseTripUrl(params: SearchParamsLike): TripRouteState {
  const rawTab = cleanId(params.get('tab'));
  const rawMode = cleanId(params.get('mode'));
  const rawList = cleanId(params.get('list'));
  const rawItem = cleanId(params.get('item'));
  const rawView = cleanId(params.get('view'));
  const rawWho = cleanId(params.get('who'));
  const rawBring = cleanId(params.get('bring'));
  const rawFilter = cleanId(params.get('filter'));
  const rawModal = cleanId(params.get('modal'));

  return normalizeTripRoute({
    tab: TAB_SET.has(rawTab) ? (rawTab as TripTab) : undefined,
    photo: cleanId(params.get('photo')),
    note: cleanId(params.get('note')),
    mode: LIST_MODE_SET.has(rawMode) ? (rawMode as ListMode) : 'buy',
    list: rawList || 'all',
    hideBought: params.get('bought') === 'hide',
    item: rawItem,
    itemView: rawView === 'edit' ? 'edit' : '',
    bringFilter: BRING_FILTER_SET.has(rawWho) ? (rawWho as BringFilter) : 'all',
    bring: rawBring,
    bringEdit: Boolean(rawBring && rawView === 'edit'),
    poll: cleanId(params.get('poll')),
    filter: EXPENSE_FILTER_SET.has(rawFilter) ? (rawFilter as ExpenseFilter) : 'all',
    grouped: params.get('grouped') === '1',
    search: params.get('q') ?? '',
    expense: cleanId(params.get('expense')),
    receipt: cleanId(params.get('receipt')),
    receiptImage: rawView === 'image',
    person: cleanId(params.get('person')),
    payment: cleanId(params.get('payment')),
    modal: MODAL_SET.has(rawModal) ? (rawModal as TripModal) : ''
  });
}

export function buildTripUrl(tripId: string, state: Partial<TripRouteState> = {}): string {
  const normalized = normalizeTripRoute(state);
  const params = new URLSearchParams();

  if (normalized.tab !== 'home') params.set('tab', normalized.tab);

  if (normalized.tab === 'home') {
    if (normalized.photo) params.set('photo', normalized.photo);
    else if (normalized.modal === 'settings') params.set('modal', 'settings');
    else if (normalized.note) params.set('note', normalized.note);
  } else if (normalized.tab === 'lists') {
    if (normalized.mode === 'consumption') {
      params.set('mode', 'consumption');
    } else if (normalized.mode === 'bring') {
      params.set('mode', 'bring');
      if (normalized.bringFilter !== 'all') params.set('who', normalized.bringFilter);
      if (normalized.person) params.set('person', normalized.person);
      if (normalized.bring) {
        params.set('bring', normalized.bring);
        if (normalized.bringEdit) params.set('view', 'edit');
      }
    } else {
      if (normalized.list && normalized.list !== 'all') params.set('list', normalized.list);
      if (normalized.hideBought) params.set('bought', 'hide');
      if (normalized.item) {
        params.set('item', normalized.item);
        if (normalized.itemView) params.set('view', normalized.itemView);
      }
    }
  } else if (normalized.tab === 'polls') {
    if (normalized.poll) params.set('poll', normalized.poll);
  } else if (normalized.tab === 'expenses') {
    if (normalized.filter !== 'all') params.set('filter', normalized.filter);
    if (normalized.grouped) params.set('grouped', '1');
    if (normalized.search) params.set('q', normalized.search);
    if (normalized.receipt) params.set('receipt', normalized.receipt);
    if (normalized.expense) params.set('expense', normalized.expense);
    if ((normalized.receipt || normalized.expense) && normalized.receiptImage)
      params.set('view', 'image');
    else if (!normalized.receipt && !normalized.expense && normalized.modal === 'tags')
      params.set('modal', 'tags');
  } else if (normalized.tab === 'people') {
    if (normalized.person) params.set('person', normalized.person);
    else if (normalized.modal === 'invite') params.set('modal', 'invite');
  } else if (normalized.tab === 'receipts') {
    if (normalized.receipt) {
      params.set('receipt', normalized.receipt);
      if (normalized.expense) params.set('expense', normalized.expense);
      if (normalized.receiptImage) params.set('view', 'image');
    }
  } else if (normalized.tab === 'settle') {
    if (normalized.payment) params.set('payment', normalized.payment);
  }

  const query = params.toString();
  return `/trip/${tripId}${query ? `?${query}` : ''}`;
}

export function fullTripUrl(
  origin: string,
  tripId: string,
  state: Partial<TripRouteState> = {}
): string {
  return `${origin}${buildTripUrl(tripId, state)}`;
}

export function tripNextPath(url: { pathname: string; search: string }): string {
  const params = new URLSearchParams(url.search);
  params.delete('auth_error');
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ''}`;
}

export function sanitizeTripRedirect(raw: string | null | undefined, tripId: string): string {
  const fallback = `/trip/${tripId}`;
  const value = (raw ?? '').trim();
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\'))
    return fallback;
  try {
    const parsed = new URL(value, 'http://local');
    if (parsed.origin !== 'http://local' || parsed.pathname !== fallback) return fallback;
    parsed.searchParams.delete('auth_error');
    const query = parsed.searchParams.toString();
    return `${parsed.pathname}${query ? `?${query}` : ''}`;
  } catch {
    return fallback;
  }
}
