import { randomUUID } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse
} from 'node:http';
import type Database from 'better-sqlite3';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool
} from '@modelcontextprotocol/sdk/types.js';
import { departureDate, tripDays, tripNights, validDate } from '#lib/dates.ts';
import { allocate, balances, settlementProgress } from '#lib/money.ts';
import { waitingPolls } from '#lib/polls.ts';
import type {
  BringItem,
  Expense,
  Member,
  NoteKind,
  Payment,
  Poll,
  ShoppingItem,
  ShoppingList,
  Tag
} from '#lib/types.ts';
import {
  addBringItems,
  claimBringItem,
  deleteBringItem,
  deleteShoppingItem,
  deleteShoppingList,
  parseBringCount,
  parseItemAmount,
  parseShoppingSubItems,
  saveBringItem,
  saveShoppingItem,
  saveShoppingList,
  saveShoppingSubItems,
  toggleBringItem,
  toggleShoppingItem,
  toggleShoppingSubItem,
  tripLists,
  updateShoppingItemSpec,
  updateShoppingSubItemQuantity
} from './lists.ts';
import {
  addConsumptionEntry,
  DEFAULT_CONSUMPTION_SLOTS,
  deleteConsumptionEntry,
  deleteConsumptionSlot,
  moveConsumptionEntry,
  parsePortionCount,
  saveConsumptionSlot,
  setConsumptionPortion,
  tripConsumption
} from './consumption.ts';
import type { WeatherDayReading, WeatherReport, WeatherTrip } from './weather.ts';
import {
  createNote,
  deleteNote,
  parseNoteContent,
  tripNote,
  tripNotes,
  updateNote
} from './notes.ts';
import {
  answerPoll,
  deletePoll,
  importPollVotes,
  parsePollInput,
  savePoll,
  setPollClosed,
  tripPoll,
  tripPolls
} from './polls.ts';
import { resolveShortIds, shortIdFormatter } from './short-ids.ts';

export type AmountInputFn = (
  value: unknown,
  currency?: unknown,
  nights?: number
) => Promise<{
  amount: number;
  input_amount: number;
  input_currency: 'CZK' | 'EUR';
}>;

export type ConvertInputFn = (
  value: unknown,
  currency?: unknown,
  nights?: number
) => Promise<number>;

export type HousikMcpDeps = {
  db: Database.Database;
  amountInput: AmountInputFn;
  convertInput: ConvertInputFn;
  readReceiptFile: (tripId: string, receiptId: string) => Promise<Buffer>;
  deleteReceipt: (tripId: string, receiptId: string) => Promise<void>;
  resolveMapLocationUrl: (raw: string) => Promise<string>;
  getWeather?: (trip: WeatherTrip, now?: number) => Promise<WeatherReport>;
  now?: () => Date;
  maxResponseBytes?: number;
};

type UserRow = {
  id: string;
  username: string;
  name: string;
  telegram_id: string;
};

type TripRow = {
  id: string;
  name: string;
  owner_id: string;
  house: string;
  start: string;
  nights: number;
  currency: string;
  posting_url: string;
  location_url: string;
  location_resolved_url: string;
  address: string;
};

type ReceiptRow = {
  id: string;
  trip_id: string;
  uploader_id: string;
  filename: string;
  mime: string;
  merchant: string;
  created: string;
};

type TripContext = {
  user: UserRow;
  trip: TripRow;
  memberId: string | null;
  role: 'owner' | 'guest';
};

type JsonObject = Record<string, unknown>;

const AUTH_PROPERTIES = {
  telegramUserId: {
    type: 'integer',
    description: 'Authenticated Telegram user ID (injected by the client).'
  },
  allowedTripIds: {
    type: 'array',
    items: { type: 'string' },
    description: 'Trip IDs opted-in for this chat (injected by the client).'
  }
} as const;

const TRIP_ID_PROPERTY = {
  tripId: {
    type: 'string',
    description:
      'Trip ID, such as trip1 (trip_id in list_trips). Optional when only one enabled trip is accessible.'
  }
} as const;

const NOTE_PROPERTIES = {
  type: {
    type: 'string',
    enum: ['text', 'code', 'wifi', 'time', 'phone', 'link'],
    description:
      'The type is never guessed from the text, so choose it yourself. text: plans, rules and instructions. code: door codes, PINs and booking numbers, shown large with a copy button. wifi: a QR code that connects phones to the network. time: check-in, departure or a booked table. phone: a host, taxi or restaurant, with a call button. link: a map, booking or ticket page to open.'
  },
  text: {
    type: 'string',
    description:
      'Markdown (max 20000 chars): headings, lists, checkboxes, tables, quotes, code and links. Required for type text; on cards it holds optional details shown under the main value.'
  },
  label: {
    type: 'string',
    description: 'Title of a code, time or link card, or the name on a phone card (max 400 chars).'
  },
  code: { type: 'string', description: 'Required for type code (max 40 chars), e.g. 7703.' },
  ssid: { type: 'string', description: 'Network name. Required for type wifi (max 32 chars).' },
  password: { type: 'string', description: 'Wi-Fi password. Omit for an open network.' },
  time: {
    type: 'string',
    description: 'Required for type time (max 13 chars), e.g. 15:00 or 8:00–10:30.'
  },
  day: { type: 'string', description: 'Optional day for type time, e.g. Fri or 20 Dec.' },
  number: { type: 'string', description: 'Phone number. Required for type phone.' },
  url: { type: 'string', description: 'Required for type link.' }
};

function schema(
  properties: Record<string, unknown>,
  required: string[] = [],
  includeTripId = true
): Tool['inputSchema'] {
  return {
    type: 'object',
    properties: {
      ...AUTH_PROPERTIES,
      ...(includeTripId ? TRIP_ID_PROPERTY : {}),
      ...properties
    },
    required: ['telegramUserId', ...required]
  };
}

export const HOUSIK_MCP_TOOLS: Tool[] = [
  {
    name: 'list_trips',
    description: 'List Housik trips accessible to the authenticated Telegram user.',
    inputSchema: schema({}, [], false)
  },
  {
    name: 'get_trip',
    description:
      'Get full trip overview: details, members, tags, shopping list summaries (including is_food), current user identity, balances, unpaid transfers, and counts (including consumption slots/entries, notes, and polls).',
    inputSchema: schema({})
  },
  {
    name: 'get_weather',
    description:
      'Get the trip weather shown on the Home screen: daily daytime (12:00) and night (03:00 following morning) feels-like temperature (°C), precipitation chance (%), sky condition, snow flag, and forecast vs 10-year historical source.',
    inputSchema: schema({})
  },
  {
    name: 'update_trip_settings',
    description: 'Update trip metadata (omitted fields stay unchanged).',
    inputSchema: schema({
      name: { type: 'string', description: 'Trip name (max 60 chars).' },
      house: { type: 'string', description: 'House or accommodation name (max 100 chars).' },
      start: { type: 'string', description: 'Arrival date in YYYY-MM-DD format.' },
      departure: { type: 'string', description: 'Departure date in YYYY-MM-DD format.' },
      address: { type: 'string', description: 'Address (max 300 chars).' },
      postingUrl: { type: 'string', description: 'Listing URL (http/https or empty string).' },
      locationUrl: { type: 'string', description: 'Map link (http/https or empty string).' }
    })
  },
  {
    name: 'list_members',
    description:
      'List everyone on the trip with member IDs and names, and which one is the current user.',
    inputSchema: schema({})
  },
  {
    name: 'add_member',
    description: 'Add an invited placeholder member to the trip by display name.',
    inputSchema: schema(
      {
        name: { type: 'string', description: 'Member name (1-20 chars).' }
      },
      ['name']
    )
  },
  {
    name: 'save_tag',
    description: 'Create a new member tag or update an existing tag.',
    inputSchema: schema(
      {
        tagId: { type: 'string', description: 'Existing tag ID to edit; omit to create.' },
        name: { type: 'string', description: 'Tag name (1-40 chars).' },
        memberIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Member IDs included in this tag.'
        }
      },
      ['name', 'memberIds']
    )
  },
  {
    name: 'delete_tag',
    description: 'Delete a tag from the trip.',
    inputSchema: schema(
      {
        tagId: { type: 'string', description: 'Tag ID to delete.' }
      },
      ['tagId']
    )
  },
  {
    name: 'get_lists',
    description:
      'Get shopping lists (with items, quantities, portions, per-portion sizes, responsible dish owner, compound sub-item ingredients, and bought state) and bring items. Supports filtering by listId, listIds, listName, section, query, bought state, or summaryOnly. Large unfiltered responses automatically return a summary of lists so you can fetch specific lists or sections without truncation.',
    inputSchema: schema({
      section: {
        type: 'string',
        enum: ['all', 'shopping', 'bring'],
        description:
          'Which section to return. Defaults to "shopping" when listId, listIds, or listName is set, otherwise "all".'
      },
      listId: {
        type: 'string',
        description: 'Optional shopping list ID to fetch a single list.'
      },
      listIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional shopping list IDs to fetch multiple specific lists in one call.'
      },
      listName: {
        type: 'string',
        description:
          'Optional shopping list name filter (case-insensitive; exact match first, otherwise substring match).'
      },
      query: {
        type: 'string',
        description:
          'Optional case-insensitive substring filter matching shopping item or sub-item titles and bring item titles or quantities.'
      },
      bought: {
        type: 'string',
        enum: ['all', 'bought', 'unbought'],
        description:
          'Filter shopping items by bought state and bring items by done state (default "all").'
      },
      summaryOnly: {
        type: 'boolean',
        description:
          'When true, return only shopping list names, IDs, and item counts plus bring counts.'
      },
      includeSubItems: {
        type: 'boolean',
        description: 'Include compound sub-items on shopping items (default true).'
      },
      offset: {
        type: 'integer',
        description:
          'Optional pagination offset for bring items (section="bring") or a single shopping list.'
      },
      limit: {
        type: 'integer',
        description:
          'Optional max items to return for bring items (section="bring") or a single shopping list (1-200).'
      }
    })
  },
  {
    name: 'save_shopping_list',
    description:
      'Create a new shopping list or update an existing shopping list (rename or toggle whether it is a food list tracked in Consumption).',
    inputSchema: schema(
      {
        listId: { type: 'string', description: 'Existing list ID to edit; omit to create.' },
        name: { type: 'string', description: 'Shopping list name (1-40 chars).' },
        isFood: {
          type: 'boolean',
          description:
            'Mark as a food list: its items appear in Consumption and their portions are read-only sums from Consumption. Non-food lists keep editable item quantities.'
        }
      },
      ['name']
    )
  },
  {
    name: 'delete_shopping_list',
    description: 'Delete a shopping list and all of its items.',
    inputSchema: schema(
      {
        listId: { type: 'string', description: 'Shopping list ID to delete.' }
      },
      ['listId']
    )
  },
  {
    name: 'save_shopping_item',
    description:
      'Add a shopping item or update an existing item. For food lists (is_food=true), portions are read-only and derived from Consumption. For non-food lists, portions/amount are editable.',
    inputSchema: schema({
      itemId: { type: 'string', description: 'Existing item ID to edit; omit to add a new item.' },
      listId: {
        type: 'string',
        description:
          'Target shopping list ID (required when creating; optional when moving/editing).'
      },
      title: { type: 'string', description: 'Item name (1-100 chars; required when creating).' },
      portions: {
        type: 'number',
        description: 'Quantity/portions for non-food lists (ignored on food lists).'
      },
      portionSize: {
        type: 'number',
        description:
          'Base amount per 1 portion (default 1; total quantity = portions * portionSize).'
      },
      amount: {
        type: 'number',
        description: 'Shortcut total quantity for non-food lists when portions is omitted.'
      },
      unit: { type: 'string', description: 'Unit label, e.g. kg, L, pcs (max 20 chars).' },
      ownerId: {
        type: ['string', 'null'],
        description:
          'Trip member ID responsible for this dish/item. Pass null or empty string to clear.'
      },
      subItems: {
        type: 'array',
        description:
          'Optional full list of compound ingredients per 1 portion (replaces existing sub-items when provided). Pass [] to clear.',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            amount: { type: 'number' },
            unit: { type: 'string' },
            bought: { type: 'boolean' }
          },
          required: ['title', 'amount']
        }
      }
    })
  },
  {
    name: 'update_shopping_item_quantity',
    description:
      'Update quantity/portions (non-food lists only), per-portion size, and/or unit of a shopping item, or the per-portion amount/unit of a sub-item.',
    inputSchema: schema({
      itemId: { type: 'string', description: 'Shopping item ID (provide itemId or subItemId).' },
      subItemId: {
        type: 'string',
        description: 'Compound sub-item ID (provide itemId or subItemId).'
      },
      portions: {
        type: 'number',
        description: 'New positive quantity/portions (only allowed for non-food lists).'
      },
      portionSize: {
        type: 'number',
        description: 'New positive per-portion size for a shopping item.'
      },
      amount: {
        type: 'number',
        description:
          'New positive quantity (for subItemId, or for non-food itemId when portions is omitted).'
      },
      unit: { type: 'string', description: 'Optional new unit (preserves existing if omitted).' }
    })
  },
  {
    name: 'get_consumption',
    description:
      'Get the trip consumption grid: trip days, meal/time slots by day (plus Anytime), placed shopping items with per-member portions (0+) and totals, and unscheduled items from food lists. Supports filtering by day or summaryOnly; large unfiltered responses automatically summarize.',
    inputSchema: schema({
      day: {
        type: 'string',
        description: 'Optional YYYY-MM-DD filter for a single day, or "" for Anytime slots.'
      },
      summaryOnly: {
        type: 'boolean',
        description:
          'When true, return slot summaries and unscheduled count without full member breakdowns.'
      }
    })
  },
  {
    name: 'save_consumption_slot',
    description: 'Create or edit a consumption slot on a trip day (or Anytime when day is "").',
    inputSchema: schema(
      {
        slotId: { type: 'string', description: 'Existing slot ID to edit; omit to create.' },
        day: {
          type: 'string',
          description: 'ISO date YYYY-MM-DD, or empty string "" for Anytime.'
        },
        title: {
          type: 'string',
          description: 'Slot name (1-40 chars), e.g. Breakfast, Lunch, Dinner, NYE Table.'
        },
        time: { type: 'string', description: 'Optional time label (max 20 chars), e.g. 11:00.' }
      },
      ['title']
    )
  },
  {
    name: 'delete_consumption_slot',
    description: 'Delete a consumption slot and all placements inside it.',
    inputSchema: schema(
      {
        slotId: { type: 'string', description: 'Slot ID to delete.' }
      },
      ['slotId']
    )
  },
  {
    name: 'save_consumption_entry',
    description:
      'Place a shopping item into a consumption slot (by slotId, or by day + slotTitle which finds/creates the slot), or move/annotate an existing entry.',
    inputSchema: schema({
      entryId: { type: 'string', description: 'Existing entry ID to move or edit note.' },
      slotId: {
        type: 'string',
        description: 'Target consumption slot ID (provide slotId or day + slotTitle).'
      },
      day: {
        type: 'string',
        description: 'Target day YYYY-MM-DD or "" for Anytime when slotId is omitted.'
      },
      slotTitle: {
        type: 'string',
        description: 'Target slot name (e.g. Dinner) when slotId is omitted.'
      },
      itemId: {
        type: 'string',
        description: 'Shopping item ID to place (required when creating).'
      },
      note: { type: 'string', description: 'Optional short note (max 120 chars).' }
    })
  },
  {
    name: 'delete_consumption_entry',
    description:
      'Remove an item placement from a consumption slot (keeps the item in shopping lists).',
    inputSchema: schema(
      {
        entryId: { type: 'string', description: 'Consumption entry ID to remove.' }
      },
      ['entryId']
    )
  },
  {
    name: 'set_consumption_portion',
    description:
      'Set how many portions (0+) a member wants for a consumption entry. Totals automatically become the read-only portions in shopping lists.',
    inputSchema: schema(
      {
        entryId: { type: 'string', description: 'Consumption entry ID.' },
        portions: {
          type: 'number',
          description: 'Portion count (0 removes the member from this entry).'
        },
        memberId: {
          type: 'string',
          description: 'Optional member ID; defaults to the current authenticated user.'
        }
      },
      ['entryId', 'portions']
    )
  },
  {
    name: 'toggle_shopping_item',
    description: 'Mark a shopping item or sub-item as bought or unbought.',
    inputSchema: schema({
      itemId: { type: 'string', description: 'Shopping item ID (provide itemId or subItemId).' },
      subItemId: {
        type: 'string',
        description: 'Compound sub-item ID (provide itemId or subItemId).'
      },
      bought: { type: 'boolean', description: 'Target bought state; toggles if omitted.' }
    })
  },
  {
    name: 'delete_shopping_item',
    description: 'Delete a shopping item.',
    inputSchema: schema(
      {
        itemId: { type: 'string', description: 'Shopping item ID to delete.' }
      },
      ['itemId']
    )
  },
  {
    name: 'save_bring_item',
    description:
      'Add one or more bring-list items (optionally for everyone or count copies) or edit an existing bring item.',
    inputSchema: schema({
      itemId: { type: 'string', description: 'Existing bring item ID to edit; omit to create.' },
      title: { type: 'string', description: 'Item name (1-100 chars; required when creating).' },
      quantity: { type: 'string', description: 'Quantity text (max 40 chars).' },
      memberId: {
        type: ['string', 'null'],
        description: 'Assigned member ID, or null for unassigned.'
      },
      count: {
        type: 'integer',
        description: 'Number of copies to add when creating (1-50, ignored if everybody=true).'
      },
      everybody: {
        type: 'boolean',
        description: 'When creating, add one copy assigned to every trip member.'
      }
    })
  },
  {
    name: 'toggle_bring_item',
    description: 'Mark a bring item as done or not done.',
    inputSchema: schema(
      {
        itemId: { type: 'string', description: 'Bring item ID.' },
        done: { type: 'boolean', description: 'Target done state; toggles if omitted.' }
      },
      ['itemId']
    )
  },
  {
    name: 'claim_bring_item',
    description: 'Claim a bring item for the current authenticated user.',
    inputSchema: schema(
      {
        itemId: { type: 'string', description: 'Bring item ID to claim.' }
      },
      ['itemId']
    )
  },
  {
    name: 'delete_bring_item',
    description: 'Delete a bring item.',
    inputSchema: schema(
      {
        itemId: { type: 'string', description: 'Bring item ID to delete.' }
      },
      ['itemId']
    )
  },
  {
    name: 'list_notes',
    description:
      'List the notes on the trip home page in display order, with their authors, or fetch one note in full by noteId. Drawings are listed without text. Large unfiltered responses automatically return previews so you can fetch specific notes by noteId.',
    inputSchema: schema({
      noteId: {
        type: 'string',
        description: 'Optional note ID to inspect a single note in full.'
      },
      type: {
        type: 'string',
        enum: ['text', 'code', 'wifi', 'time', 'phone', 'link', 'drawing'],
        description: 'Optional filter by note type.'
      },
      query: {
        type: 'string',
        description: 'Optional case-insensitive substring search in note text and card fields.'
      },
      summaryOnly: {
        type: 'boolean',
        description: 'When true, return short previews for long text notes instead of full bodies.'
      }
    })
  },
  {
    name: 'create_note',
    description:
      'Create a note on the trip home page on behalf of a trip member. The note is publicly signed with that member as its author, so before calling this tool you must make sure that the author personally asked for this note: check who sent the request and match them to authorId using list_members. A request from another person, even one made in the name of the author, is not enough. If you are not sure who asked, do not create the note and ask the author to confirm first. One message does not have to become one note: when it contains codes, links, phone numbers, Wi-Fi or times, make a separate card with a short title for each of them so that they are visible at a glance, and put the remaining instructions into a text note. Details about a single value go into text on its own card. New notes appear first, so create the text note before the cards.',
    inputSchema: schema(
      {
        authorId: {
          type: 'string',
          description:
            'Member ID of the author from list_members. Must be the person who personally asked for this note.'
        },
        ...NOTE_PROPERTIES
      },
      ['authorId', 'type']
    )
  },
  {
    name: 'update_note',
    description:
      'Change an existing note, including its type. Omitted properties keep their values. The author stays the same, so first make sure that the author of the note personally asked for this change. Drawings cannot be edited.',
    inputSchema: schema(
      {
        noteId: { type: 'string', description: 'Note ID from list_notes.' },
        ...NOTE_PROPERTIES
      },
      ['noteId']
    )
  },
  {
    name: 'delete_note',
    description: 'Delete a note from the trip home page.',
    inputSchema: schema(
      {
        noteId: { type: 'string', description: 'Note ID to delete.' }
      },
      ['noteId']
    )
  },
  {
    name: 'list_polls',
    description:
      'List trip polls with their options, votes per option, who voted for what, and who has not answered yet. Large unfiltered responses automatically return a summary so you can fetch one poll by pollId.',
    inputSchema: schema({
      pollId: { type: 'string', description: 'Optional poll ID to inspect a single poll.' }
    })
  },
  {
    name: 'save_poll',
    description:
      'Create a poll or edit an existing one: change its question, and add, rename or remove options. Omitted fields and options stay unchanged, and renamed options keep their votes.',
    inputSchema: schema({
      pollId: { type: 'string', description: 'Existing poll ID to edit; omit to create.' },
      question: {
        type: 'string',
        description: 'Poll question (1-120 chars; required when creating).'
      },
      multiple: {
        type: 'boolean',
        description:
          'Whether a person may choose several options (default true when creating). Switching to false clears the votes of everyone who chose several.'
      },
      addOptions: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Names of new options (1-80 chars each; at least one when creating, up to 30 per poll).'
      },
      updateOptions: {
        type: 'array',
        description: 'Existing options of this poll to rename.',
        items: {
          type: 'object',
          properties: {
            optionId: { type: 'string' },
            title: { type: 'string', description: 'New option name (1-80 chars).' }
          },
          required: ['optionId', 'title']
        }
      },
      removeOptionIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Option IDs of this poll to remove together with their votes.'
      }
    })
  },
  {
    name: 'answer_poll',
    description:
      'Vote in a poll as the current authenticated user. Replaces their previous answer, so pass every option they choose.',
    inputSchema: schema(
      {
        pollId: { type: 'string', description: 'Poll ID.' },
        optionIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'All chosen option IDs; [] takes the vote back.'
        }
      },
      ['pollId', 'optionIds']
    )
  },
  {
    name: 'import_poll_votes',
    description:
      'Copy the votes of a poll that was held elsewhere, such as in Telegram, so people do not have to vote again. Create the poll with save_poll first, then pass every voter by the name shown in the original poll together with everything they chose. Names must match exactly one trip member; never guess who somebody is. Voters who do not match, have not joined yet or already answered in Housik are skipped and reported. Members can change their imported vote later. An import cannot be undone, so before calling this tool show the names and choices to the user and get their confirmation.',
    inputSchema: schema(
      {
        pollId: { type: 'string', description: 'Poll ID.' },
        votes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Voter name exactly as in the original poll.' },
              memberId: {
                type: 'string',
                description:
                  'Only for a name that differs in Housik: the member ID the user confirmed for this voter.'
              },
              optionIds: {
                type: 'array',
                items: { type: 'string' },
                description: 'All options this voter chose.'
              }
            },
            required: ['name', 'optionIds']
          }
        }
      },
      ['pollId', 'votes']
    )
  },
  {
    name: 'close_poll',
    description: 'Close voting in a poll, or reopen it. The results stay visible.',
    inputSchema: schema(
      {
        pollId: { type: 'string', description: 'Poll ID.' },
        closed: { type: 'boolean', description: 'Defaults to true; false reopens voting.' }
      },
      ['pollId']
    )
  },
  {
    name: 'delete_poll',
    description: 'Delete a poll with its options and votes.',
    inputSchema: schema(
      {
        pollId: { type: 'string', description: 'Poll ID to delete.' }
      },
      ['pollId']
    )
  },
  {
    name: 'list_receipts',
    description:
      'List receipts (with items when small, or compact headers when large), or inspect a single receipt by receiptId (optionally returning the receipt image).',
    inputSchema: schema({
      receiptId: {
        type: 'string',
        description: 'Optional receipt ID to inspect a single receipt.'
      },
      includeImage: {
        type: 'boolean',
        description:
          'When receiptId is set, include the stored receipt image for visual inspection.'
      },
      includeItems: {
        type: 'boolean',
        description:
          'Include itemized expenses when listing all receipts (set false for compact headers; automatically omitted if full output exceeds size budget).'
      }
    })
  },
  {
    name: 'update_receipt',
    description:
      'Edit receipt data: rename merchant, change uploader/payer, add items, update items, or remove items.',
    inputSchema: schema(
      {
        receiptId: { type: 'string', description: 'Receipt ID to update.' },
        merchant: { type: 'string', description: 'New merchant/receipt name (1-80 chars).' },
        uploaderId: { type: 'string', description: 'New uploader member ID.' },
        updateItemsPayer: {
          type: 'boolean',
          description: 'When uploaderId changes, also update payer_id on its items (default true).'
        },
        addItems: {
          type: 'array',
          description: 'New expense items to add to this receipt.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              amount: {
                type: 'number',
                description: 'Amount in major currency units (e.g. 125.50), NOT cents.'
              },
              currency: { type: 'string', enum: ['CZK', 'EUR'] },
              payerId: { type: 'string' },
              kind: { type: 'string', enum: ['product', 'other', 'rent'] },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              note: { type: 'string' },
              tagIds: { type: 'array', items: { type: 'string' } },
              memberIds: { type: 'array', items: { type: 'string' } }
            },
            required: ['title', 'amount']
          }
        },
        updateItems: {
          type: 'array',
          description: 'Existing items on this receipt to update (omitted fields stay unchanged).',
          items: {
            type: 'object',
            properties: {
              expenseId: { type: 'string' },
              title: { type: 'string' },
              amount: {
                type: 'number',
                description: 'Amount in major currency units (e.g. 125.50), NOT cents.'
              },
              currency: { type: 'string', enum: ['CZK', 'EUR'] },
              payerId: { type: 'string' },
              kind: { type: 'string', enum: ['product', 'other', 'rent'] },
              date: { type: 'string', description: 'YYYY-MM-DD' },
              note: { type: 'string' },
              tagIds: { type: 'array', items: { type: 'string' } },
              memberIds: { type: 'array', items: { type: 'string' } },
              shareExplicit: { type: 'boolean' }
            },
            required: ['expenseId']
          }
        },
        removeItemIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Expense IDs belonging to this receipt to remove.'
        }
      },
      ['receiptId']
    )
  },
  {
    name: 'delete_receipt',
    description: 'Delete a receipt, its file, and all expenses linked to it.',
    inputSchema: schema(
      {
        receiptId: { type: 'string', description: 'Receipt ID to delete.' }
      },
      ['receiptId']
    )
  },
  {
    name: 'list_expenses',
    description:
      'List trip expenses with per-member shares, tags, and choices. Supports filtering and pagination.',
    inputSchema: schema({
      receiptId: { type: 'string', description: 'Optional filter by receipt ID.' },
      payerId: { type: 'string', description: 'Optional filter by payer member ID.' },
      kind: { type: 'string', enum: ['rent', 'product', 'other'] },
      query: {
        type: 'string',
        description: 'Optional case-insensitive substring filter on expense title or note.'
      },
      limit: {
        type: 'integer',
        description: 'Optional max expenses to return (1-200).'
      },
      offset: {
        type: 'integer',
        description: 'Optional pagination offset (default 0).'
      }
    })
  },
  {
    name: 'save_expense',
    description:
      'Create a new expense or update an existing expense (amount is in major currency units, e.g. 450 or 19.90, NOT cents).',
    inputSchema: schema({
      expenseId: { type: 'string', description: 'Existing expense ID to edit; omit to create.' },
      title: {
        type: 'string',
        description: 'Expense title (1-100 chars; required when creating).'
      },
      amount: {
        type: 'number',
        description: 'Amount in major currency units (e.g. 450 or 19.90), NOT cents.'
      },
      currency: { type: 'string', enum: ['CZK', 'EUR'], description: 'Defaults to CZK.' },
      payerId: { type: 'string', description: 'Payer member ID (required when creating).' },
      kind: { type: 'string', enum: ['rent', 'product', 'other'] },
      date: { type: 'string', description: 'YYYY-MM-DD (defaults to today when creating).' },
      note: { type: 'string', description: 'Optional note (max 300 chars).' },
      nightly: {
        type: 'boolean',
        description: 'For rent expenses, multiply amount by trip nights.'
      },
      tagIds: { type: 'array', items: { type: 'string' } },
      memberIds: { type: 'array', items: { type: 'string' } },
      shareExplicit: { type: 'boolean' },
      receiptId: { type: ['string', 'null'], description: 'Optional receipt ID to attach to.' }
    })
  },
  {
    name: 'delete_expense',
    description: 'Delete an expense from the trip.',
    inputSchema: schema(
      {
        expenseId: { type: 'string', description: 'Expense ID to delete.' }
      },
      ['expenseId']
    )
  },
  {
    name: 'set_expense_choice',
    description:
      'Set the current authenticated user’s personal split choice on an expense (default, share, exclude, full, or extra).',
    inputSchema: schema(
      {
        expenseId: { type: 'string', description: 'Expense ID.' },
        mode: {
          type: 'string',
          enum: ['default', 'share', 'exclude', 'full', 'extra']
        },
        extra: {
          type: 'number',
          description: 'Required for mode="extra": extra contribution in major currency units.'
        },
        currency: { type: 'string', enum: ['CZK', 'EUR'] }
      },
      ['expenseId', 'mode']
    )
  },
  {
    name: 'list_payments',
    description:
      'List trip payments (showing pending/paid status, incoming/outgoing direction, can_confirm/can_undo flags for current user), balances, and unpaid settlement transfers.',
    inputSchema: schema({
      status: {
        type: 'string',
        enum: ['all', 'pending', 'paid'],
        description: 'Filter payments by status (default all).'
      },
      direction: {
        type: 'string',
        enum: ['all', 'incoming', 'outgoing', 'mine'],
        description: 'Filter payments relative to current user (default all).'
      },
      limit: {
        type: 'integer',
        description: 'Optional max payments to return (1-200).'
      },
      offset: {
        type: 'integer',
        description: 'Optional pagination offset (default 0).'
      }
    })
  },
  {
    name: 'record_payment',
    description:
      'Declare a payment involving the current authenticated user (as sender or receiver). Receiver-recorded payments are Paid immediately; sender-recorded payments stay Pending until confirmed by the receiver.',
    inputSchema: schema(
      {
        fromMemberId: { type: 'string', description: 'Sender member ID.' },
        toMemberId: { type: 'string', description: 'Receiver member ID.' },
        amount: {
          type: 'number',
          description: 'Payment amount in major currency units (e.g. 500 or 125.50), NOT cents.'
        },
        currency: { type: 'string', enum: ['CZK', 'EUR'], description: 'Defaults to CZK.' },
        date: { type: 'string', description: 'YYYY-MM-DD (defaults to today).' },
        note: { type: 'string', description: 'Optional note (max 200 chars).' },
        confirmDuplicate: {
          type: 'boolean',
          description: 'Set true only after confirming a duplicate-amount warning.'
        }
      },
      ['fromMemberId', 'toMemberId', 'amount']
    )
  },
  {
    name: 'confirm_payment',
    description:
      'Approve/confirm a Pending payment sent to the current authenticated user. Strictly restricted to the payment receiver.',
    inputSchema: schema(
      {
        paymentId: { type: 'string', description: 'Pending payment ID to confirm.' }
      },
      ['paymentId']
    )
  },
  {
    name: 'undo_payment',
    description:
      'Move a Paid payment back to Pending, or delete a Pending payment. Strictly restricted to the payment sender or receiver.',
    inputSchema: schema(
      {
        paymentId: { type: 'string', description: 'Payment ID.' },
        expectedState: {
          type: 'string',
          enum: ['pending', 'paid'],
          description: 'Observed current state of the payment before modifying.'
        }
      },
      ['paymentId', 'expectedState']
    )
  }
];

function centsToMajor(value: number): number {
  return Math.round(value) / 100;
}

function parseTelegramUserId(raw: unknown): string {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) return String(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim()) && Number(raw.trim()) > 0)
    return raw.trim();
  throw new Error('A valid authenticated Telegram user ID is required.');
}

function parseAllowedTripIds(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string'))
    throw new Error('Invalid allowedTripIds.');
  return [...new Set(raw.map((entry) => entry.trim()).filter(Boolean))];
}

function requireString(value: unknown, field: string, max = 100): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || trimmed.length > max) throw new Error(`Check ${field}.`);
  return trimmed;
}

function optionalHttpUrl(value: unknown, label: string): string {
  const trimmed = String(value ?? '').trim();
  if (trimmed.length > 2048) throw new Error(`${label} is too long.`);
  if (trimmed) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error(`Enter an http or https ${label.toLowerCase()}.`);
    }
    if (!['http:', 'https:'].includes(url.protocol))
      throw new Error(`Enter an http or https ${label.toLowerCase()}.`);
  }
  return trimmed;
}

function isoToday(now: () => Date): string {
  return now().toISOString().slice(0, 10);
}

function findUserByTelegramId(db: Database.Database, telegramId: string): UserRow | undefined {
  return db
    .prepare('SELECT id,username,name,telegram_id FROM users WHERE telegram_id=?')
    .get(telegramId) as UserRow | undefined;
}

function loadTripSnapshot(db: Database.Database, tripId: string) {
  const trip = db
    .prepare(
      'SELECT id,name,owner_id,house,start,nights,currency,posting_url,location_url,location_resolved_url,address FROM trips WHERE id=?'
    )
    .get(tripId) as TripRow | undefined;
  if (!trip) throw new Error('Trip not found.');
  const members = db
    .prepare(
      'SELECT id,trip_id,name,username,color,user_id FROM members WHERE trip_id=? ORDER BY rowid'
    )
    .all(tripId) as (Member & { user_id: string | null })[];
  const tags = (
    db.prepare('SELECT * FROM tags WHERE trip_id=? ORDER BY rowid').all(tripId) as Omit<
      Tag,
      'members'
    >[]
  ).map((tag) => ({
    ...tag,
    members: (
      db.prepare('SELECT member_id FROM tag_members WHERE tag_id=?').all(tag.id) as {
        member_id: string;
      }[]
    ).map((row) => row.member_id)
  }));
  const expenses = (
    db
      .prepare('SELECT * FROM expenses WHERE trip_id=? ORDER BY date DESC, rowid DESC')
      .all(tripId) as Expense[]
  ).map((expense) => ({
    ...expense,
    tag_ids: (() => {
      const rows = db
        .prepare('SELECT tag_id FROM expense_tags WHERE expense_id=? ORDER BY rowid')
        .all(expense.id) as { tag_id: string }[];
      return rows.length
        ? rows.map((row) => row.tag_id)
        : !expense.share_explicit && expense.tag_id
          ? [expense.tag_id]
          : [];
    })(),
    member_ids: (() => {
      const rows = db
        .prepare('SELECT member_id FROM expense_members WHERE expense_id=? ORDER BY rowid')
        .all(expense.id) as { member_id: string }[];
      return rows.length ? rows.map((row) => row.member_id) : undefined;
    })(),
    choices: db
      .prepare(
        'SELECT member_id,mode,extra,input_extra,input_currency FROM choices WHERE expense_id=?'
      )
      .all(expense.id) as Expense['choices']
  }));
  const payments = db
    .prepare('SELECT * FROM payments WHERE trip_id=? ORDER BY date DESC, rowid DESC')
    .all(tripId) as Payment[];
  const receipts = db
    .prepare('SELECT * FROM receipts WHERE trip_id=? ORDER BY rowid DESC')
    .all(tripId) as ReceiptRow[];
  const { shoppingLists, bringItems } = tripLists(db, tripId);
  return { trip, members, tags, expenses, payments, receipts, shoppingLists, bringItems };
}

function assertAllocations(db: Database.Database, tripId: string) {
  const snapshot = loadTripSnapshot(db, tripId);
  for (const expense of snapshot.expenses) allocate(expense, snapshot.members, snapshot.tags);
}

function assertMemberExists(db: Database.Database, tripId: string, memberId: string) {
  if (!db.prepare('SELECT 1 FROM members WHERE trip_id=? AND id=?').get(tripId, memberId))
    throw new Error('Choose someone on this trip.');
}

function listAccessibleTrips(db: Database.Database, user: UserRow, allowedTripIds?: string[]) {
  const rows = db
    .prepare(
      `SELECT DISTINCT t.id,t.name,t.house,t.start,t.nights,t.currency,
        (SELECT COUNT(*) FROM members WHERE trip_id=t.id) AS people,
        (SELECT COALESCE(SUM(amount),0) FROM expenses WHERE trip_id=t.id) AS total,
        CASE WHEN t.owner_id=? THEN 'owner' ELSE 'guest' END AS role
       FROM trips t
       LEFT JOIN members m ON m.trip_id=t.id
       WHERE t.owner_id=? OR m.user_id=?
       ORDER BY t.created DESC, t.rowid DESC`
    )
    .all(user.id, user.id, user.id) as {
    id: string;
    name: string;
    house: string;
    start: string;
    nights: number;
    currency: string;
    people: number;
    total: number;
    role: 'owner' | 'guest';
  }[];

  const filtered = allowedTripIds ? rows.filter((row) => allowedTripIds.includes(row.id)) : rows;

  return filtered.map((row) => {
    const snapshot = loadTripSnapshot(db, row.id);
    const myMember = snapshot.members.find((member) => member.user_id === user.id);
    const ledger = balances(snapshot.members, snapshot.expenses, snapshot.tags, snapshot.payments);
    const myNet = myMember ? (ledger.find((entry) => entry.id === myMember.id)?.net ?? 0) : 0;
    return {
      id: row.id,
      name: row.name,
      house: row.house,
      start: row.start,
      departure: departureDate(row.start, row.nights),
      nights: row.nights,
      currency: row.currency,
      people_count: row.people,
      total_czk: centsToMajor(row.total),
      my_net_czk: centsToMajor(myNet),
      role: row.role,
      my_member_id: myMember?.id ?? null,
      members: snapshot.members.map((member) => ({ id: member.id, name: member.name }))
    };
  });
}

function requireTripContext(db: Database.Database, args: JsonObject): TripContext {
  const telegramId = parseTelegramUserId(args.telegramUserId);
  const allowedTripIds = parseAllowedTripIds(args.allowedTripIds);
  const user = findUserByTelegramId(db, telegramId);
  if (!user)
    throw new Error(
      'No Housik account is linked to this Telegram user. Sign in to Housik with Telegram first.'
    );

  let tripId = typeof args.tripId === 'string' ? args.tripId.trim() : '';
  if (allowedTripIds) {
    if (tripId) {
      if (!allowedTripIds.includes(tripId))
        throw new Error('This trip is not enabled in this chat. Enable it with /trips.');
    } else {
      const accessible = listAccessibleTrips(db, user, allowedTripIds);
      if (accessible.length === 1) tripId = accessible[0].id;
      else if (accessible.length === 0)
        throw new Error(
          'No enabled Housik trips are accessible to your Telegram account in this chat.'
        );
      else {
        const { shortId } = shortIdFormatter(db);
        throw new Error(
          `Multiple trips are enabled in this chat (${accessible.map((t) => `${t.name}: ${shortId(t.id)}`).join(', ')}). Specify tripId.`
        );
      }
    }
  } else if (!tripId) {
    throw new Error('tripId is required.');
  }

  const trip = db
    .prepare(
      'SELECT id,name,owner_id,house,start,nights,currency,posting_url,location_url,location_resolved_url,address FROM trips WHERE id=?'
    )
    .get(tripId) as TripRow | undefined;
  if (!trip) throw new Error('Trip not found.');

  const member = db
    .prepare('SELECT id FROM members WHERE trip_id=? AND user_id=?')
    .get(tripId, user.id) as { id: string } | undefined;
  const role: 'owner' | 'guest' = trip.owner_id === user.id ? 'owner' : 'guest';
  if (role === 'guest' && !member) throw new Error('You do not have access to this trip.');

  return { user, trip, memberId: member?.id ?? null, role };
}

function formatExpense(
  expense: Expense,
  members: Member[],
  tags: Tag[],
  memberNames: Map<string, string>,
  tagNames: Map<string, string>
) {
  const shares = allocate(expense, members, tags);
  return {
    id: expense.id,
    title: expense.title,
    amount_czk: centsToMajor(expense.amount),
    input_amount:
      expense.input_amount !== undefined && expense.input_amount !== null
        ? centsToMajor(expense.input_amount)
        : centsToMajor(expense.amount),
    input_currency: expense.input_currency ?? 'CZK',
    nightly: Boolean(expense.input_nightly),
    payer_id: expense.payer_id,
    payer_name: memberNames.get(expense.payer_id) ?? expense.payer_id,
    kind: expense.kind,
    date: expense.date,
    note: expense.note,
    receipt_id: expense.receipt_id,
    tag_ids: expense.tag_ids ?? [],
    tag_names: (expense.tag_ids ?? []).map((tid) => tagNames.get(tid) ?? tid),
    member_ids: expense.member_ids ?? null,
    share_explicit: Boolean(expense.share_explicit),
    choices: expense.choices.map((choice) => ({
      member_id: choice.member_id,
      member_name: memberNames.get(choice.member_id) ?? choice.member_id,
      mode: choice.mode,
      extra_czk: centsToMajor(choice.extra)
    })),
    shares: [...shares.entries()]
      .filter(([, value]) => value > 0)
      .map(([memberId, value]) => ({
        member_id: memberId,
        member_name: memberNames.get(memberId) ?? memberId,
        share_czk: centsToMajor(value)
      }))
  };
}

function formatPayment(
  payment: Payment,
  memberNames: Map<string, string>,
  currentMemberId: string | null
) {
  const status = payment.confirmed_at === null ? 'pending' : 'paid';
  const direction =
    currentMemberId && payment.to_id === currentMemberId
      ? 'incoming'
      : currentMemberId && payment.from_id === currentMemberId
        ? 'outgoing'
        : 'third_party';
  return {
    id: payment.id,
    from_id: payment.from_id,
    from_name: memberNames.get(payment.from_id) ?? payment.from_id,
    to_id: payment.to_id,
    to_name: memberNames.get(payment.to_id) ?? payment.to_id,
    amount_czk: centsToMajor(payment.amount),
    date: payment.date,
    note: payment.note,
    status,
    confirmed_at: payment.confirmed_at,
    direction_for_current_user: direction,
    can_confirm: Boolean(
      currentMemberId && status === 'pending' && payment.to_id === currentMemberId
    ),
    can_undo: Boolean(
      currentMemberId && (payment.from_id === currentMemberId || payment.to_id === currentMemberId)
    )
  };
}

function formatMembers(db: Database.Database, tripId: string, currentMemberId: string | null) {
  const members = db
    .prepare('SELECT id,name FROM members WHERE trip_id=? ORDER BY rowid')
    .all(tripId) as Pick<Member, 'id' | 'name'>[];
  return members.map((member) => ({
    ...member,
    is_current_user: member.id === currentMemberId
  }));
}

function formatNotes(db: Database.Database, ctx: TripContext) {
  const names = new Map(
    formatMembers(db, ctx.trip.id, ctx.memberId).map((member) => [member.id, member.name])
  );
  return tripNotes(db, ctx.trip.id).map((note) => ({
    id: note.id,
    author_id: note.author_id,
    author_name: names.get(note.author_id),
    type: note.kind,
    ...note.fields,
    text: note.kind === 'drawing' ? null : note.body
  }));
}

function formatPoll(poll: Poll, memberNames: Map<string, string>) {
  const names = (ids: string[]) => ids.map((id) => memberNames.get(id) ?? id);
  return {
    id: poll.id,
    question: poll.question,
    multiple: poll.multiple,
    closed: poll.closed,
    options: poll.options.map((option) => ({
      id: option.id,
      title: option.title,
      votes: option.votes.length,
      voter_ids: option.votes,
      voter_names: names(option.votes)
    })),
    waiting_ids: poll.waiting,
    waiting_names: names(poll.waiting)
  };
}

const DEFAULT_MAX_RESPONSE_BYTES = 12_000;
const NOTE_PREVIEW_CHARS = 160;
const VALID_NOTE_TYPES = new Set<NoteKind>([
  'text',
  'code',
  'wifi',
  'time',
  'phone',
  'link',
  'drawing'
]);

function utf8Bytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function parseOptionalStringArray(raw: unknown, field: string): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string'))
    throw new Error(`Invalid ${field}.`);
  return [...new Set(raw.map((entry) => entry.trim()).filter(Boolean))];
}

function parsePagination(rawArgs: JsonObject): {
  offset: number;
  limit: number | undefined;
  explicit: boolean;
} {
  let offset = 0;
  if (rawArgs.offset !== undefined) {
    if (
      typeof rawArgs.offset !== 'number' ||
      !Number.isSafeInteger(rawArgs.offset) ||
      rawArgs.offset < 0
    )
      throw new Error('Invalid offset.');
    offset = rawArgs.offset;
  }
  let limit: number | undefined;
  if (rawArgs.limit !== undefined) {
    if (
      typeof rawArgs.limit !== 'number' ||
      !Number.isInteger(rawArgs.limit) ||
      rawArgs.limit < 1 ||
      rawArgs.limit > 200
    )
      throw new Error('Invalid limit.');
    limit = rawArgs.limit;
  }
  return {
    offset,
    limit,
    explicit: rawArgs.offset !== undefined || rawArgs.limit !== undefined
  };
}

function paginateToBudget<T>(
  items: T[],
  pagination: { offset: number; limit: number | undefined; explicit: boolean },
  fits: (payload: Record<string, unknown>) => boolean,
  buildPayload: (slice: T[], meta?: Record<string, unknown>) => Record<string, unknown>,
  hint: string
): Record<string, unknown> {
  const { offset, limit, explicit } = pagination;
  const window = limit !== undefined ? items.slice(offset, offset + limit) : items.slice(offset);
  const makeMeta = (count: number, truncated: boolean): Record<string, unknown> => {
    const hasMore = offset + count < items.length;
    return {
      total_count: items.length,
      returned_count: count,
      has_more: hasMore,
      ...(hasMore ? { next_offset: offset + count } : {}),
      ...(truncated ? { truncated: true, hint } : {})
    };
  };

  const initial = buildPayload(window, explicit ? makeMeta(window.length, false) : undefined);
  if (window.length <= 1 || fits(initial)) return initial;

  let low = 1;
  let high = window.length - 1;
  let best = 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = buildPayload(window.slice(0, mid), makeMeta(mid, true));
    if (fits(candidate)) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return buildPayload(window.slice(0, best), makeMeta(best, true));
}

function formatShoppingListSummary(list: ShoppingList) {
  return {
    id: list.id,
    name: list.name,
    is_food: list.is_food,
    items_count: list.items.length,
    unbought_count: list.items.filter((item) => !item.bought).length
  };
}

function formatBringSummary(items: BringItem[]) {
  const doneCount = items.filter((item) => item.done).length;
  return {
    total_count: items.length,
    remaining_count: items.length - doneCount,
    done_count: doneCount
  };
}

function formatShoppingItem(
  item: ShoppingItem,
  memberNames: Map<string, string>,
  includeSubItems: boolean
) {
  return {
    id: item.id,
    title: item.title,
    amount: item.amount,
    portions: item.portions,
    scheduled: item.scheduled,
    ...(item.unit ? { unit: item.unit } : {}),
    ...(item.portion_size !== 1 ? { portion_size: item.portion_size } : {}),
    ...(item.owner_id
      ? {
          owner_id: item.owner_id,
          owner_name: memberNames.get(item.owner_id) ?? item.owner_id
        }
      : {}),
    bought: item.bought,
    ...(includeSubItems && item.sub_items.length > 0
      ? {
          sub_items: item.sub_items.map((sub) => ({
            id: sub.id,
            title: sub.title,
            amount_per_portion: sub.amount,
            total_amount: Math.round(sub.amount * item.portions * 1000) / 1000,
            ...(sub.unit ? { unit: sub.unit } : {}),
            bought: sub.bought
          }))
        }
      : !includeSubItems && item.sub_items.length > 0
        ? { sub_items_count: item.sub_items.length }
        : {})
  };
}

function formatBringItem(item: BringItem, memberNames: Map<string, string>) {
  return {
    id: item.id,
    title: item.title,
    ...(item.quantity ? { quantity: item.quantity } : {}),
    done: item.done,
    ...(item.member_id
      ? {
          member_id: item.member_id,
          member_name: memberNames.get(item.member_id) ?? item.member_id
        }
      : {})
  };
}

function summarizeNote(note: ReturnType<typeof formatNotes>[number]) {
  if (typeof note.text === 'string' && note.text.length > NOTE_PREVIEW_CHARS) {
    const { text, ...rest } = note;
    return {
      ...rest,
      text_preview: `${text.slice(0, NOTE_PREVIEW_CHARS).trimEnd()}…`,
      text_length: text.length
    };
  }
  return note;
}

function noteMatchesQuery(note: ReturnType<typeof formatNotes>[number], needle: string): boolean {
  for (const [key, value] of Object.entries(note)) {
    if (key === 'id' || key === 'author_id' || key === 'type') continue;
    if (typeof value === 'string' && value.toLowerCase().includes(needle)) return true;
  }
  return false;
}

function jsonResult(
  data: Record<string, unknown>,
  extraContent: CallToolResult['content'] = []
): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }, ...extraContent],
    structuredContent: data
  };
}

function formatBalancesAndTransfers(
  snapshot: ReturnType<typeof loadTripSnapshot>,
  currentMemberId: string | null
) {
  const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
  const ledger = balances(snapshot.members, snapshot.expenses, snapshot.tags, snapshot.payments);
  const plan = settlementProgress(
    snapshot.members,
    snapshot.expenses,
    snapshot.tags,
    snapshot.payments
  );
  return {
    memberNames,
    balances: ledger.map((row) => ({
      member_id: row.id,
      member_name: memberNames.get(row.id) ?? row.id,
      is_current_user: row.id === currentMemberId,
      spent_czk: centsToMajor(row.spent),
      share_czk: centsToMajor(row.share),
      sent_czk: centsToMajor(row.sent),
      received_czk: centsToMajor(row.received),
      net_czk: centsToMajor(row.net)
    })),
    unpaid_transfers: plan.transfers.map((transfer) => ({
      from_id: transfer.from,
      from_name: memberNames.get(transfer.from) ?? transfer.from,
      to_id: transfer.to,
      to_name: memberNames.get(transfer.to) ?? transfer.to,
      remaining_czk: centsToMajor(transfer.amount),
      original_total_czk: centsToMajor(transfer.total),
      involves_current_user: Boolean(
        currentMemberId && (transfer.from === currentMemberId || transfer.to === currentMemberId)
      )
    }))
  };
}

function validateTagsAndMembers(
  db: Database.Database,
  tripId: string,
  tagIdsRaw: unknown,
  memberIdsRaw: unknown,
  explicit: boolean
): { tagIds?: string[]; memberIds?: string[] } {
  let tagIds: string[] | undefined;
  if (tagIdsRaw !== undefined) {
    if (!Array.isArray(tagIdsRaw) || tagIdsRaw.some((entry) => typeof entry !== 'string'))
      throw new Error('Choose tags from this trip.');
    tagIds = [...new Set(tagIdsRaw as string[])];
    for (const tagId of tagIds) {
      if (!db.prepare('SELECT 1 FROM tags WHERE id=? AND trip_id=?').get(tagId, tripId))
        throw new Error('Choose tags from this trip.');
    }
  }
  let memberIds: string[] | undefined;
  if (memberIdsRaw !== undefined) {
    if (
      !Array.isArray(memberIdsRaw) ||
      (!memberIdsRaw.length && !explicit) ||
      memberIdsRaw.some((entry) => typeof entry !== 'string')
    )
      throw new Error('Choose who shares this expense.');
    memberIds = [...new Set(memberIdsRaw as string[])];
    for (const memberId of memberIds) assertMemberExists(db, tripId, memberId);
  }
  return { tagIds, memberIds };
}

export async function executeHousikMcpTool(
  deps: HousikMcpDeps,
  toolName: string,
  rawArgs: JsonObject
): Promise<CallToolResult> {
  const { db } = deps;
  const { shorten } = shortIdFormatter(db);

  if (toolName === 'list_trips') {
    const telegramId = parseTelegramUserId(rawArgs.telegramUserId);
    const allowedTripIds = parseAllowedTripIds(rawArgs.allowedTripIds);
    const user = findUserByTelegramId(db, telegramId);
    if (!user) return jsonResult({ linked: false, user: null, trips: [] });
    return jsonResult({
      linked: true,
      user: { id: user.id, name: user.name, telegram_id: user.telegram_id },
      trips: listAccessibleTrips(db, user, allowedTripIds).map(({ id, ...trip }) => ({
        id,
        ...shorten({ trip_id: id, ...trip })
      }))
    });
  }

  const { structuredContent, content } = await executeTripTool(
    deps,
    toolName,
    resolveShortIds(db, rawArgs)
  );
  return jsonResult(shorten(structuredContent!), content.slice(1));
}

async function executeTripTool(
  deps: HousikMcpDeps,
  toolName: string,
  rawArgs: JsonObject
): Promise<CallToolResult> {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const maxBytes = deps.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const { shortId, shorten } = shortIdFormatter(db);
  const fits = (payload: Record<string, unknown>) => utf8Bytes(shorten(payload)) <= maxBytes;

  const ctx = requireTripContext(db, rawArgs);
  const tripId = ctx.trip.id;
  const pollMemberNames = () =>
    new Map(formatMembers(db, tripId, ctx.memberId).map((member) => [member.id, member.name]));

  switch (toolName) {
    case 'get_trip': {
      const snapshot = loadTripSnapshot(db, tripId);
      const {
        memberNames,
        balances: ledger,
        unpaid_transfers
      } = formatBalancesAndTransfers(snapshot, ctx.memberId);
      const pendingPayments = snapshot.payments.filter((payment) => payment.confirmed_at === null);
      const pendingIncoming = ctx.memberId
        ? pendingPayments.filter((payment) => payment.to_id === ctx.memberId).length
        : 0;
      const polls = tripPolls(db, tripId);
      const consumptionSlots = tripConsumption(db, tripId);
      return jsonResult({
        trip: {
          id: snapshot.trip.id,
          name: snapshot.trip.name,
          house: snapshot.trip.house,
          start: snapshot.trip.start,
          departure: departureDate(snapshot.trip.start, snapshot.trip.nights),
          nights: snapshot.trip.nights,
          currency: snapshot.trip.currency,
          address: snapshot.trip.address,
          posting_url: snapshot.trip.posting_url,
          location_url: snapshot.trip.location_url
        },
        current_member: ctx.memberId
          ? { id: ctx.memberId, name: memberNames.get(ctx.memberId) ?? ctx.user.name }
          : null,
        members: formatMembers(db, tripId, ctx.memberId),
        tags: snapshot.tags.map((tag) => ({
          id: tag.id,
          name: tag.name,
          member_ids: tag.members,
          member_names: tag.members.map((mid) => memberNames.get(mid) ?? mid)
        })),
        shopping_lists: snapshot.shoppingLists.map(formatShoppingListSummary),
        balances: ledger,
        unpaid_transfers,
        summary: {
          expenses_count: snapshot.expenses.length,
          receipts_count: snapshot.receipts.length,
          pending_payments_count: pendingPayments.length,
          pending_incoming_for_me_count: pendingIncoming,
          shopping_lists_count: snapshot.shoppingLists.length,
          bring_items_count: snapshot.bringItems.length,
          consumption_slots_count: consumptionSlots.length,
          consumption_entries_count: consumptionSlots.reduce(
            (sum, slot) => sum + slot.entries.length,
            0
          ),
          notes_count: tripNotes(db, tripId).length,
          polls_count: polls.length,
          polls_waiting_for_me_count: waitingPolls(polls, ctx.memberId).length
        }
      });
    }

    case 'get_weather': {
      if (!deps.getWeather) throw new Error('Weather is not configured on this server.');
      const report = await deps.getWeather(ctx.trip, now().getTime());
      if (report === null) {
        return jsonResult({
          trip_id: tripId,
          status: 'unavailable',
          reason: 'Trip has already ended or weather is unavailable for these dates.'
        });
      }
      if (report === 'location') {
        return jsonResult({
          trip_id: tripId,
          status: 'location_missing',
          reason: 'Add a map link or coordinates to the trip settings to load weather.'
        });
      }
      const formatReading = (reading: WeatherDayReading | undefined) => {
        if (!reading) return null;
        const hasAny =
          reading.temperature !== null || reading.chance !== null || reading.sky !== null;
        const source = !hasAny
          ? 'unavailable'
          : reading.historical.length === 0
            ? 'forecast'
            : reading.historical.length === 3
              ? 'historical'
              : 'mixed';
        return {
          temperature_c: reading.temperature,
          precipitation_chance: reading.chance,
          sky: reading.sky,
          snow: reading.snow,
          source,
          ...(source === 'mixed' ? { historical_fields: reading.historical } : {})
        };
      };
      const daysByDate = new Map(report.days.map((day) => [day.date, day]));
      const nightsByDate = new Map(report.nights.map((night) => [night.date, night]));
      const allDates = [
        ...new Set([
          ...report.days.map((day) => day.date),
          ...report.nights.map((night) => night.date)
        ])
      ].sort();
      return jsonResult({
        trip_id: tripId,
        status: 'ok',
        historical_end_year: report.lastYear,
        days: allDates.map((date) => ({
          date,
          day: formatReading(daysByDate.get(date)),
          night: formatReading(nightsByDate.get(date))
        }))
      });
    }

    case 'update_trip_settings': {
      const name =
        rawArgs.name !== undefined ? requireString(rawArgs.name, 'name', 60) : ctx.trip.name;
      const start = rawArgs.start !== undefined ? validDate(String(rawArgs.start)) : ctx.trip.start;
      const currentDeparture = departureDate(ctx.trip.start, ctx.trip.nights);
      const departure =
        rawArgs.departure !== undefined ? validDate(String(rawArgs.departure)) : currentDeparture;
      const nights = tripNights(start, departure);
      if (db.prepare('SELECT 1 FROM trips WHERE name=? COLLATE NOCASE AND id!=?').get(name, tripId))
        throw new Error('That trip name is taken.');
      const house =
        rawArgs.house !== undefined ? String(rawArgs.house).trim().slice(0, 100) : ctx.trip.house;
      const address =
        rawArgs.address !== undefined
          ? String(rawArgs.address).trim().slice(0, 300)
          : ctx.trip.address;
      const postingUrl =
        rawArgs.postingUrl !== undefined
          ? optionalHttpUrl(rawArgs.postingUrl, 'Posting link')
          : ctx.trip.posting_url;
      const locationUrl =
        rawArgs.locationUrl !== undefined
          ? optionalHttpUrl(rawArgs.locationUrl, 'Location link')
          : ctx.trip.location_url;
      const resolvedLocation =
        locationUrl === ctx.trip.location_url
          ? ctx.trip.location_resolved_url
          : locationUrl
            ? await deps.resolveMapLocationUrl(locationUrl)
            : '';
      db.prepare(
        'UPDATE trips SET name=?,house=?,start=?,nights=?,posting_url=?,location_url=?,location_resolved_url=?,address=? WHERE id=?'
      ).run(name, house, start, nights, postingUrl, locationUrl, resolvedLocation, address, tripId);
      return jsonResult({
        updated: true,
        trip: {
          id: tripId,
          name,
          house,
          start,
          departure: departureDate(start, nights),
          nights,
          address,
          posting_url: postingUrl,
          location_url: locationUrl
        }
      });
    }

    case 'list_members':
      return jsonResult({ trip_id: tripId, members: formatMembers(db, tripId, ctx.memberId) });

    case 'add_member': {
      const name = requireString(rawArgs.name, 'name', 20);
      const username = name.toLowerCase();
      if (
        db
          .prepare('SELECT 1 FROM members WHERE trip_id=? AND username=? COLLATE NOCASE')
          .get(tripId, username)
      )
        throw new Error('Name is already invited.');
      const count = (
        db.prepare('SELECT COUNT(*) AS n FROM members WHERE trip_id=?').get(tripId) as { n: number }
      ).n;
      const memberId = randomUUID();
      db.prepare(
        'INSERT INTO members(id,trip_id,name,username,color,user_id) VALUES(?,?,?,?,?,NULL)'
      ).run(memberId, tripId, name, username, count % 6);
      return jsonResult({ id: memberId, name });
    }

    case 'save_tag': {
      const name = requireString(rawArgs.name, 'name', 40);
      const existingTagId =
        typeof rawArgs.tagId === 'string' && rawArgs.tagId.trim() ? rawArgs.tagId.trim() : '';
      const tagId = existingTagId || randomUUID();
      if (!Array.isArray(rawArgs.memberIds) || rawArgs.memberIds.some((m) => typeof m !== 'string'))
        throw new Error('Select at least one person.');
      const people = [...new Set(rawArgs.memberIds as string[])];
      if (!people.length) throw new Error('Select at least one person.');
      people.forEach((memberId) => assertMemberExists(db, tripId, memberId));
      if (
        existingTagId &&
        !db.prepare('SELECT 1 FROM tags WHERE id=? AND trip_id=?').get(existingTagId, tripId)
      )
        throw new Error('Tag not found.');
      if (
        db
          .prepare('SELECT id FROM tags WHERE name=? AND trip_id=? AND id!=?')
          .get(name, tripId, tagId)
      )
        throw new Error('Tag name is already used.');
      db.transaction(() => {
        db.prepare(
          'INSERT INTO tags VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name'
        ).run(tagId, tripId, name);
        db.prepare('DELETE FROM tag_members WHERE tag_id=?').run(tagId);
        for (const memberId of people)
          db.prepare('INSERT INTO tag_members VALUES(?,?)').run(tagId, memberId);
        assertAllocations(db, tripId);
      })();
      return jsonResult({ id: tagId, name, member_ids: people });
    }

    case 'delete_tag': {
      const tagId = requireString(rawArgs.tagId, 'tagId', 100);
      db.transaction(() => {
        const result = db.prepare('DELETE FROM tags WHERE id=? AND trip_id=?').run(tagId, tripId);
        if (!result.changes) throw new Error('Tag not found.');
        assertAllocations(db, tripId);
      })();
      return jsonResult({ deleted: true, id: tagId });
    }

    case 'get_lists': {
      const snapshot = loadTripSnapshot(db, tripId);
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
      const singleListId = typeof rawArgs.listId === 'string' ? rawArgs.listId.trim() : '';
      const multiListIds = parseOptionalStringArray(rawArgs.listIds, 'listIds');
      const requestedIds = [
        ...new Set([...(singleListId ? [singleListId] : []), ...(multiListIds ?? [])])
      ];
      const knownListIds = new Set(snapshot.shoppingLists.map((list) => list.id));
      for (const id of requestedIds) {
        if (!knownListIds.has(id)) throw new Error('List not found.');
      }

      const listNameRaw = typeof rawArgs.listName === 'string' ? rawArgs.listName.trim() : '';
      const listNameLower = listNameRaw.toLowerCase();
      const queryRaw = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
      const queryLower = queryRaw.toLowerCase();

      const section =
        rawArgs.section !== undefined
          ? String(rawArgs.section)
          : requestedIds.length > 0 || listNameRaw
            ? 'shopping'
            : 'all';
      if (section !== 'all' && section !== 'shopping' && section !== 'bring')
        throw new Error('Invalid section.');

      const boughtFilter = rawArgs.bought !== undefined ? String(rawArgs.bought) : 'all';
      if (boughtFilter !== 'all' && boughtFilter !== 'bought' && boughtFilter !== 'unbought')
        throw new Error('Invalid bought filter.');

      const summaryOnly = rawArgs.summaryOnly === true;
      const includeSubItems = rawArgs.includeSubItems !== false;
      const pagination = parsePagination(rawArgs);

      let matchedLists = snapshot.shoppingLists;
      if (requestedIds.length > 0) {
        const requestedSet = new Set(requestedIds);
        matchedLists = matchedLists.filter((list) => requestedSet.has(list.id));
      }
      if (listNameLower) {
        const exact = matchedLists.filter(
          (list) => list.name.trim().toLowerCase() === listNameLower
        );
        matchedLists =
          exact.length > 0
            ? exact
            : matchedLists.filter((list) => list.name.toLowerCase().includes(listNameLower));
      }

      let filteredLists = matchedLists.map((list) => ({
        ...list,
        items: list.items.filter((item) => {
          if (boughtFilter === 'bought' && !item.bought) return false;
          if (boughtFilter === 'unbought' && item.bought) return false;
          if (queryLower) {
            const matchesTitle = item.title.toLowerCase().includes(queryLower);
            const matchesSub = item.sub_items.some((sub) =>
              sub.title.toLowerCase().includes(queryLower)
            );
            if (!matchesTitle && !matchesSub) return false;
          }
          return true;
        })
      }));
      if (queryLower && requestedIds.length === 0 && !listNameLower) {
        filteredLists = filteredLists.filter((list) => list.items.length > 0);
      }

      const filteredBring = snapshot.bringItems.filter((item) => {
        if (boughtFilter === 'bought' && !item.done) return false;
        if (boughtFilter === 'unbought' && item.done) return false;
        if (queryLower) {
          const matchesTitle = item.title.toLowerCase().includes(queryLower);
          const matchesQty = item.quantity.toLowerCase().includes(queryLower);
          if (!matchesTitle && !matchesQty) return false;
        }
        return true;
      });

      const buildSummaryPayload = (truncated: boolean, hint?: string): Record<string, unknown> => ({
        trip_id: tripId,
        summary_only: true,
        ...(truncated ? { truncated: true, hint } : {}),
        ...(section !== 'bring'
          ? { shopping_lists: filteredLists.map(formatShoppingListSummary) }
          : {}),
        ...(section !== 'shopping' ? { bring_summary: formatBringSummary(filteredBring) } : {})
      });

      if (summaryOnly) return jsonResult(buildSummaryPayload(false));

      if (section === 'bring') {
        const formattedBring = filteredBring.map((item) => formatBringItem(item, memberNames));
        return jsonResult(
          paginateToBudget(
            formattedBring,
            pagination,
            fits,
            (slice, meta) => ({
              trip_id: tripId,
              bring_items: slice,
              ...(meta ?? {})
            }),
            'Bring items output exceeded size budget. Pass offset/limit or filter by query or bought.'
          )
        );
      }

      if (section === 'shopping' && filteredLists.length === 1) {
        const target = filteredLists[0];
        const formattedItems = target.items.map((item) =>
          formatShoppingItem(item, memberNames, includeSubItems)
        );
        return jsonResult(
          paginateToBudget(
            formattedItems,
            pagination,
            fits,
            (slice, meta) => ({
              trip_id: tripId,
              shopping_lists: [
                { id: target.id, name: target.name, is_food: target.is_food, items: slice }
              ],
              ...(meta ?? {})
            }),
            'Shopping list output exceeded size budget. Pass offset/limit, query, bought, or set includeSubItems: false.'
          )
        );
      }

      const fullPayload: Record<string, unknown> = {
        trip_id: tripId,
        shopping_lists: filteredLists.map((list) => ({
          id: list.id,
          name: list.name,
          is_food: list.is_food,
          items: list.items.map((item) => formatShoppingItem(item, memberNames, includeSubItems))
        })),
        ...(section === 'all'
          ? { bring_items: filteredBring.map((item) => formatBringItem(item, memberNames)) }
          : {})
      };

      if (!fits(fullPayload)) {
        return jsonResult(
          buildSummaryPayload(
            true,
            'Lists output exceeded size budget. Call get_lists with listId, listIds, listName, section ("shopping" or "bring"), or query.'
          )
        );
      }

      return jsonResult(fullPayload);
    }

    case 'save_shopping_list': {
      const listId =
        typeof rawArgs.listId === 'string' && rawArgs.listId.trim()
          ? rawArgs.listId.trim()
          : undefined;
      const name = requireString(rawArgs.name, 'name', 40);
      const isFood = typeof rawArgs.isFood === 'boolean' ? rawArgs.isFood : undefined;
      const savedId = saveShoppingList(db, tripId, { id: listId, name, is_food: isFood });
      const row = db.prepare('SELECT is_food FROM shopping_lists WHERE id=?').get(savedId) as {
        is_food: number;
      };
      return jsonResult({ id: savedId, name, is_food: row.is_food === 1 });
    }

    case 'delete_shopping_list': {
      const listId = requireString(rawArgs.listId, 'listId', 100);
      if (!db.prepare('SELECT 1 FROM shopping_lists WHERE id=? AND trip_id=?').get(listId, tripId))
        throw new Error('List not found.');
      deleteShoppingList(db, tripId, listId);
      return jsonResult({ deleted: true, id: listId });
    }

    case 'save_shopping_item': {
      const existingId =
        typeof rawArgs.itemId === 'string' && rawArgs.itemId.trim()
          ? rawArgs.itemId.trim()
          : undefined;
      const existing = existingId
        ? (db
            .prepare(
              'SELECT id,list_id,title,unit,portion_size,owner_id FROM shopping_items WHERE id=? AND trip_id=?'
            )
            .get(existingId, tripId) as
            | {
                id: string;
                list_id: string;
                title: string;
                unit: string;
                portion_size: number;
                owner_id: string | null;
              }
            | undefined)
        : undefined;
      if (existingId && !existing) throw new Error('Item not found.');

      const listId =
        rawArgs.listId !== undefined
          ? requireString(rawArgs.listId, 'listId', 100)
          : existing?.list_id;
      if (!listId) throw new Error('listId is required.');

      const title =
        rawArgs.title !== undefined ? requireString(rawArgs.title, 'title', 100) : existing?.title;
      if (!title) throw new Error('title is required.');

      const portions =
        rawArgs.portions !== undefined ? parseItemAmount(rawArgs.portions) : undefined;
      const portionSize =
        rawArgs.portionSize !== undefined ? parseItemAmount(rawArgs.portionSize) : undefined;
      const amount = rawArgs.amount !== undefined ? parseItemAmount(rawArgs.amount) : undefined;
      const unit =
        rawArgs.unit !== undefined
          ? String(rawArgs.unit).trim().slice(0, 20)
          : (existing?.unit ?? '');
      const ownerId =
        rawArgs.ownerId === undefined
          ? existing?.owner_id
          : rawArgs.ownerId === null || rawArgs.ownerId === ''
            ? null
            : requireString(rawArgs.ownerId, 'ownerId', 100);
      const subItemsInput =
        rawArgs.subItems !== undefined ? parseShoppingSubItems(rawArgs.subItems) : undefined;

      const saved = db.transaction(() => {
        const itemId = saveShoppingItem(db, tripId, {
          id: existingId,
          list_id: listId,
          title,
          portions,
          portion_size: portionSize,
          amount,
          unit,
          owner_id: ownerId
        });
        const subItems =
          subItemsInput !== undefined
            ? saveShoppingSubItems(db, tripId, itemId, subItemsInput)
            : undefined;
        const loaded = tripLists(db, tripId)
          .shoppingLists.flatMap((list) => list.items)
          .find((entry) => entry.id === itemId)!;
        return { itemId, subItems, loaded };
      })();

      return jsonResult({
        id: saved.itemId,
        list_id: listId,
        title,
        amount: saved.loaded.amount,
        portions: saved.loaded.portions,
        portion_size: saved.loaded.portion_size,
        scheduled: saved.loaded.scheduled,
        unit: saved.loaded.unit,
        ...(saved.loaded.owner_id ? { owner_id: saved.loaded.owner_id } : {}),
        ...(saved.subItems !== undefined ? { sub_items: saved.subItems } : {})
      });
    }

    case 'update_shopping_item_quantity': {
      const itemId = typeof rawArgs.itemId === 'string' ? rawArgs.itemId.trim() : '';
      const subItemId = typeof rawArgs.subItemId === 'string' ? rawArgs.subItemId.trim() : '';
      if ((itemId && subItemId) || (!itemId && !subItemId))
        throw new Error('Provide either itemId or subItemId.');
      if (itemId) {
        const current = db
          .prepare('SELECT portion_size,unit FROM shopping_items WHERE id=? AND trip_id=?')
          .get(itemId, tripId) as { portion_size: number; unit: string } | undefined;
        if (!current) throw new Error('Item not found.');
        const nextPortionSize =
          rawArgs.portionSize !== undefined
            ? parseItemAmount(rawArgs.portionSize)
            : current.portion_size > 0
              ? current.portion_size
              : 1;
        const nextPortions =
          rawArgs.portions !== undefined
            ? parseItemAmount(rawArgs.portions)
            : rawArgs.amount !== undefined
              ? Math.round((parseItemAmount(rawArgs.amount) / nextPortionSize) * 1000) / 1000
              : undefined;
        const unit =
          rawArgs.unit !== undefined ? String(rawArgs.unit).trim().slice(0, 20) : current.unit;
        const updated = updateShoppingItemSpec(db, tripId, itemId, {
          ...(nextPortions !== undefined ? { portions: nextPortions } : {}),
          portion_size: nextPortionSize,
          unit
        });
        return jsonResult({ id: itemId, ...updated });
      }
      const amount = parseItemAmount(rawArgs.amount);
      const currentSub = db
        .prepare('SELECT unit FROM shopping_sub_items WHERE id=? AND trip_id=?')
        .get(subItemId, tripId) as { unit: string } | undefined;
      if (!currentSub) throw new Error('Item not found.');
      const unit =
        rawArgs.unit !== undefined ? String(rawArgs.unit).trim().slice(0, 20) : currentSub.unit;
      updateShoppingSubItemQuantity(db, tripId, subItemId, amount, unit);
      return jsonResult({ sub_item_id: subItemId, amount, unit });
    }

    case 'get_consumption': {
      const snapshot = loadTripSnapshot(db, tripId);
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
      const itemsById = new Map(
        snapshot.shoppingLists.flatMap((list) =>
          list.items.map((item) => [item.id, { item, list_name: list.name }])
        )
      );
      const slots = tripConsumption(db, tripId);
      const dayFilter = rawArgs.day !== undefined ? String(rawArgs.day).trim() : undefined;
      const filteredSlots =
        dayFilter !== undefined ? slots.filter((slot) => slot.day === dayFilter) : slots;
      const scheduledIds = new Set(
        slots.flatMap((slot) => slot.entries.map((entry) => entry.item_id))
      );
      const foodLists = snapshot.shoppingLists.filter((list) => list.is_food);
      const unscheduled = foodLists.flatMap((list) =>
        list.items
          .filter((item) => !scheduledIds.has(item.id))
          .map((item) => ({
            id: item.id,
            list_id: list.id,
            list_name: list.name,
            title: item.title
          }))
      );
      const days = tripDays(snapshot.trip.start, snapshot.trip.nights);
      const buildSummary = (truncated: boolean) => ({
        trip_id: tripId,
        trip_days: days,
        default_slot_titles: [...DEFAULT_CONSUMPTION_SLOTS],
        summary_only: true,
        ...(truncated
          ? {
              truncated: true,
              hint: 'Consumption output exceeded size budget. Pass day ("YYYY-MM-DD" or "") to inspect one day in full.'
            }
          : {}),
        slots: filteredSlots.map((slot) => ({
          id: slot.id,
          day: slot.day,
          title: slot.title,
          ...(slot.time ? { time: slot.time } : {}),
          entries_count: slot.entries.length,
          entries: slot.entries.map((entry) => ({
            id: entry.id,
            item_id: entry.item_id,
            title: itemsById.get(entry.item_id)?.item.title ?? entry.item_id,
            total_portions: entry.total_portions
          }))
        })),
        unscheduled_count: unscheduled.length
      });

      if (rawArgs.summaryOnly === true) return jsonResult(buildSummary(false));

      const fullPayload = {
        trip_id: tripId,
        trip_days: days,
        default_slot_titles: [...DEFAULT_CONSUMPTION_SLOTS],
        slots: filteredSlots.map((slot) => ({
          id: slot.id,
          day: slot.day,
          title: slot.title,
          ...(slot.time ? { time: slot.time } : {}),
          entries: slot.entries.map((entry) => {
            const found = itemsById.get(entry.item_id);
            return {
              id: entry.id,
              item_id: entry.item_id,
              title: found?.item.title ?? entry.item_id,
              list_name: found?.list_name ?? '',
              ...(entry.note ? { note: entry.note } : {}),
              total_portions: entry.total_portions,
              portions: entry.portions.map((portion) => ({
                member_id: portion.member_id,
                member_name: memberNames.get(portion.member_id) ?? portion.member_id,
                portions: portion.portions
              }))
            };
          })
        })),
        unscheduled_items: unscheduled
      };
      if (!fits(fullPayload) && dayFilter === undefined) return jsonResult(buildSummary(true));
      return jsonResult(fullPayload);
    }

    case 'save_consumption_slot': {
      const slotId =
        typeof rawArgs.slotId === 'string' && rawArgs.slotId.trim()
          ? rawArgs.slotId.trim()
          : undefined;
      const day = rawArgs.day !== undefined ? String(rawArgs.day).trim() : '';
      const title = requireString(rawArgs.title, 'title', 40);
      const time =
        rawArgs.time !== undefined ? String(rawArgs.time).trim().slice(0, 20) : undefined;
      const savedId = saveConsumptionSlot(db, tripId, { id: slotId, day, title, time });
      return jsonResult({ id: savedId, day, title, ...(time ? { time } : {}) });
    }

    case 'delete_consumption_slot': {
      const slotId = requireString(rawArgs.slotId, 'slotId', 100);
      if (
        !db.prepare('SELECT 1 FROM consumption_slots WHERE id=? AND trip_id=?').get(slotId, tripId)
      )
        throw new Error('Slot not found.');
      deleteConsumptionSlot(db, tripId, { id: slotId });
      return jsonResult({ deleted: true, id: slotId });
    }

    case 'save_consumption_entry': {
      const entryId =
        typeof rawArgs.entryId === 'string' && rawArgs.entryId.trim()
          ? rawArgs.entryId.trim()
          : undefined;
      const slotId =
        typeof rawArgs.slotId === 'string' && rawArgs.slotId.trim()
          ? rawArgs.slotId.trim()
          : undefined;
      const day = rawArgs.day !== undefined ? String(rawArgs.day).trim() : undefined;
      const slotTitle =
        typeof rawArgs.slotTitle === 'string' && rawArgs.slotTitle.trim()
          ? rawArgs.slotTitle.trim()
          : undefined;
      if (entryId) {
        if (slotId || slotTitle) {
          moveConsumptionEntry(db, tripId, {
            entry_id: entryId,
            target_slot_id: slotId,
            target_day: day,
            target_slot_title: slotTitle
          });
        }
        if (rawArgs.note !== undefined) {
          const updated = db
            .prepare('UPDATE consumption_entries SET note=? WHERE id=? AND trip_id=?')
            .run(String(rawArgs.note).trim().slice(0, 120), entryId, tripId);
          if (!updated.changes) throw new Error('Entry not found.');
        }
        const row = db
          .prepare(
            'SELECT id,slot_id,item_id,note FROM consumption_entries WHERE id=? AND trip_id=?'
          )
          .get(entryId, tripId) as
          { id: string; slot_id: string; item_id: string; note: string } | undefined;
        if (!row) throw new Error('Entry not found.');
        return jsonResult(row);
      }
      if (!slotId && !slotTitle) throw new Error('Provide slotId or slotTitle.');
      const itemId = requireString(rawArgs.itemId, 'itemId', 100);
      const note = rawArgs.note !== undefined ? String(rawArgs.note) : undefined;
      const created = addConsumptionEntry(db, tripId, {
        slot_id: slotId,
        day,
        slot_title: slotTitle,
        item_id: itemId,
        note
      });
      return jsonResult({ id: created.id, slot_id: created.slot_id, item_id: itemId });
    }

    case 'delete_consumption_entry': {
      const entryId = requireString(rawArgs.entryId, 'entryId', 100);
      if (
        !db
          .prepare('SELECT 1 FROM consumption_entries WHERE id=? AND trip_id=?')
          .get(entryId, tripId)
      )
        throw new Error('Entry not found.');
      deleteConsumptionEntry(db, tripId, entryId);
      return jsonResult({ deleted: true, id: entryId });
    }

    case 'set_consumption_portion': {
      const entryId = requireString(rawArgs.entryId, 'entryId', 100);
      const memberId =
        typeof rawArgs.memberId === 'string' && rawArgs.memberId.trim()
          ? rawArgs.memberId.trim()
          : ctx.memberId;
      if (!memberId) throw new Error('Join this trip first.');
      const updated = setConsumptionPortion(
        db,
        tripId,
        entryId,
        memberId,
        parsePortionCount(rawArgs.portions)
      );
      return jsonResult(updated);
    }

    case 'toggle_shopping_item': {
      const itemId = typeof rawArgs.itemId === 'string' ? rawArgs.itemId.trim() : '';
      const subItemId = typeof rawArgs.subItemId === 'string' ? rawArgs.subItemId.trim() : '';
      if ((itemId && subItemId) || (!itemId && !subItemId))
        throw new Error('Provide either itemId or subItemId.');
      const bought = typeof rawArgs.bought === 'boolean' ? rawArgs.bought : undefined;
      if (itemId) {
        toggleShoppingItem(db, tripId, itemId, bought);
        const row = db
          .prepare('SELECT bought FROM shopping_items WHERE id=? AND trip_id=?')
          .get(itemId, tripId) as { bought: number };
        return jsonResult({ id: itemId, bought: row.bought === 1 });
      }
      toggleShoppingSubItem(db, tripId, subItemId, bought);
      const row = db
        .prepare('SELECT item_id,bought FROM shopping_sub_items WHERE id=? AND trip_id=?')
        .get(subItemId, tripId) as { item_id: string; bought: number };
      return jsonResult({ sub_item_id: subItemId, item_id: row.item_id, bought: row.bought === 1 });
    }

    case 'delete_shopping_item': {
      const itemId = requireString(rawArgs.itemId, 'itemId', 100);
      if (!db.prepare('SELECT 1 FROM shopping_items WHERE id=? AND trip_id=?').get(itemId, tripId))
        throw new Error('Item not found.');
      deleteShoppingItem(db, tripId, itemId);
      return jsonResult({ deleted: true, id: itemId });
    }

    case 'save_bring_item': {
      const existingId =
        typeof rawArgs.itemId === 'string' && rawArgs.itemId.trim()
          ? rawArgs.itemId.trim()
          : undefined;
      if (existingId) {
        const existing = db
          .prepare('SELECT member_id,title,quantity FROM bring_items WHERE id=? AND trip_id=?')
          .get(existingId, tripId) as
          { member_id: string | null; title: string; quantity: string } | undefined;
        if (!existing) throw new Error('Item not found.');
        const title =
          rawArgs.title !== undefined ? requireString(rawArgs.title, 'title', 100) : existing.title;
        const quantity =
          rawArgs.quantity !== undefined
            ? String(rawArgs.quantity).trim().slice(0, 40)
            : existing.quantity;
        const memberId =
          rawArgs.memberId === undefined
            ? existing.member_id
            : rawArgs.memberId === null || rawArgs.memberId === ''
              ? null
              : requireString(rawArgs.memberId, 'memberId', 100);
        const savedId = saveBringItem(db, tripId, {
          id: existingId,
          member_id: memberId,
          title,
          quantity
        });
        return jsonResult({ id: savedId, title, quantity, member_id: memberId });
      }
      const title = requireString(rawArgs.title, 'title', 100);
      const quantity = String(rawArgs.quantity ?? '')
        .trim()
        .slice(0, 40);
      const everybody = rawArgs.everybody === true;
      const count = everybody ? 1 : parseBringCount(rawArgs.count ?? 1);
      const memberId =
        rawArgs.memberId === undefined || rawArgs.memberId === null || rawArgs.memberId === ''
          ? null
          : requireString(rawArgs.memberId, 'memberId', 100);
      const items = addBringItems(db, tripId, {
        member_id: memberId,
        title,
        quantity,
        count,
        everybody
      });
      return jsonResult({ count: items.length, items });
    }

    case 'toggle_bring_item': {
      const itemId = requireString(rawArgs.itemId, 'itemId', 100);
      const done = typeof rawArgs.done === 'boolean' ? rawArgs.done : undefined;
      toggleBringItem(db, tripId, itemId, done);
      const row = db
        .prepare('SELECT done FROM bring_items WHERE id=? AND trip_id=?')
        .get(itemId, tripId) as { done: number };
      return jsonResult({ id: itemId, done: row.done === 1 });
    }

    case 'claim_bring_item': {
      if (!ctx.memberId) throw new Error('Join this trip first.');
      const itemId = requireString(rawArgs.itemId, 'itemId', 100);
      claimBringItem(db, tripId, itemId, ctx.memberId);
      return jsonResult({ id: itemId, member_id: ctx.memberId });
    }

    case 'delete_bring_item': {
      const itemId = requireString(rawArgs.itemId, 'itemId', 100);
      if (!db.prepare('SELECT 1 FROM bring_items WHERE id=? AND trip_id=?').get(itemId, tripId))
        throw new Error('Item not found.');
      deleteBringItem(db, tripId, itemId);
      return jsonResult({ deleted: true, id: itemId });
    }

    case 'list_notes': {
      const notes = formatNotes(db, ctx);
      const noteId = typeof rawArgs.noteId === 'string' ? rawArgs.noteId.trim() : '';
      if (noteId) {
        const note = notes.find((entry) => entry.id === noteId);
        if (!note) throw new Error('Note not found.');
        return jsonResult({ trip_id: tripId, note });
      }
      const typeFilter = typeof rawArgs.type === 'string' ? rawArgs.type.trim() : '';
      if (typeFilter && !VALID_NOTE_TYPES.has(typeFilter as NoteKind))
        throw new Error('Invalid note type.');
      const queryLower =
        typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
      const filtered = notes.filter((note) => {
        if (typeFilter && note.type !== typeFilter) return false;
        if (queryLower && !noteMatchesQuery(note, queryLower)) return false;
        return true;
      });
      if (rawArgs.summaryOnly === true) {
        return jsonResult({
          trip_id: tripId,
          summary_only: true,
          notes: filtered.map(summarizeNote)
        });
      }
      const fullPayload = { trip_id: tripId, notes: filtered };
      if (!fits(fullPayload)) {
        return jsonResult({
          trip_id: tripId,
          summary_only: true,
          truncated: true,
          hint: 'Notes output exceeded size budget. Call list_notes with noteId to read a specific note in full, or filter by type or query.',
          notes: filtered.map(summarizeNote)
        });
      }
      return jsonResult(fullPayload);
    }

    case 'create_note': {
      const authorId = requireString(rawArgs.authorId, 'authorId', 100);
      const content = parseNoteContent({ ...rawArgs, kind: rawArgs.type, body: rawArgs.text });
      const noteId = createNote(db, tripId, authorId, content);
      return jsonResult({ note: formatNotes(db, ctx).find((note) => note.id === noteId) });
    }

    case 'update_note': {
      const noteId = requireString(rawArgs.noteId, 'noteId', 100);
      const current = tripNote(db, tripId, noteId);
      if (current.kind === 'drawing') throw new Error('Drawings can only be edited in Housik.');
      const { type = current.kind, text = current.body, ...fields } = rawArgs;
      const content = parseNoteContent({ ...current.fields, ...fields, kind: type, body: text });
      updateNote(db, tripId, noteId, content);
      return jsonResult({ note: formatNotes(db, ctx).find((note) => note.id === noteId) });
    }

    case 'delete_note': {
      const noteId = requireString(rawArgs.noteId, 'noteId', 100);
      tripNote(db, tripId, noteId);
      deleteNote(db, tripId, noteId);
      return jsonResult({ deleted: true, id: noteId });
    }

    case 'list_polls': {
      const memberNames = pollMemberNames();
      const polls = tripPolls(db, tripId);
      const pollId = typeof rawArgs.pollId === 'string' ? rawArgs.pollId.trim() : '';
      if (pollId)
        return jsonResult({ poll: formatPoll(tripPoll(db, tripId, pollId), memberNames) });
      const fullPayload = {
        trip_id: tripId,
        polls: polls.map((poll) => formatPoll(poll, memberNames))
      };
      if (fits(fullPayload)) return jsonResult(fullPayload);
      return jsonResult({
        trip_id: tripId,
        summary_only: true,
        truncated: true,
        hint: 'Polls output exceeded size budget. Call list_polls with pollId to read the options and votes of one poll.',
        polls: polls.map((poll) => ({
          id: poll.id,
          question: poll.question,
          closed: poll.closed,
          options_count: poll.options.length,
          waiting_count: poll.waiting.length
        }))
      });
    }

    case 'save_poll': {
      if (!ctx.memberId) throw new Error('Join this trip first.');
      const pollId = typeof rawArgs.pollId === 'string' ? rawArgs.pollId.trim() : '';
      const current = pollId ? tripPoll(db, tripId, pollId) : undefined;
      const added = parseOptionalStringArray(rawArgs.addOptions, 'addOptions') ?? [];
      const updates = rawArgs.updateOptions ?? [];
      const removed = parseOptionalStringArray(rawArgs.removeOptionIds, 'removeOptionIds') ?? [];
      if (!Array.isArray(updates)) throw new Error('Invalid updateOptions.');
      const changes = new Map(
        (updates as JsonObject[]).map((update) => [String(update?.optionId ?? ''), update])
      );
      const known = new Set(current?.options.map((option) => option.id));
      if ([...changes.keys(), ...removed].some((id) => !known.has(id)))
        throw new Error('Option not found.');
      // The website's form parser applies the same limits here.
      const form = new FormData();
      if (current) form.set('id', current.id);
      form.set('question', String(rawArgs.question ?? current?.question ?? ''));
      form.set('multiple', String(rawArgs.multiple ?? current?.multiple ?? true));
      form.set('removed', JSON.stringify(removed));
      form.set(
        'options',
        JSON.stringify([
          ...(current?.options ?? [])
            .filter((option) => !removed.includes(option.id))
            .map(({ id, title }) => ({
              id,
              title: changes.get(id)?.title ?? title
            })),
          ...added.map((title) => ({ title }))
        ])
      );
      const savedId = savePoll(db, tripId, parsePollInput(form));
      return jsonResult({ poll: formatPoll(tripPoll(db, tripId, savedId), pollMemberNames()) });
    }

    case 'answer_poll': {
      if (!ctx.memberId) throw new Error('Join this trip first.');
      const pollId = requireString(rawArgs.pollId, 'pollId', 100);
      const options = parseOptionalStringArray(rawArgs.optionIds, 'optionIds');
      if (!options) throw new Error('Invalid optionIds.');
      answerPoll(db, tripId, pollId, ctx.memberId, options);
      return jsonResult({ poll: formatPoll(tripPoll(db, tripId, pollId), pollMemberNames()) });
    }

    case 'import_poll_votes': {
      const pollId = requireString(rawArgs.pollId, 'pollId', 100);
      if (!Array.isArray(rawArgs.votes) || !rawArgs.votes.length) throw new Error('Invalid votes.');
      const { imported, skipped } = importPollVotes(
        db,
        tripId,
        pollId,
        (rawArgs.votes as JsonObject[]).map((vote) => {
          const name = requireString(vote?.name, 'name', 100);
          const options = parseOptionalStringArray(vote.optionIds, 'optionIds');
          if (!options?.length) throw new Error(`Pass the options ${name} chose.`);
          return {
            name,
            memberId: vote.memberId === undefined ? undefined : String(vote.memberId),
            options
          };
        })
      );
      return jsonResult({
        imported: imported.map(({ name, memberId }) => ({ name, member_id: memberId })),
        skipped,
        poll: formatPoll(tripPoll(db, tripId, pollId), pollMemberNames())
      });
    }

    case 'close_poll': {
      const pollId = requireString(rawArgs.pollId, 'pollId', 100);
      tripPoll(db, tripId, pollId);
      const closed = rawArgs.closed !== false;
      setPollClosed(db, tripId, pollId, closed);
      return jsonResult({ id: pollId, closed });
    }

    case 'delete_poll': {
      const pollId = requireString(rawArgs.pollId, 'pollId', 100);
      tripPoll(db, tripId, pollId);
      deletePoll(db, tripId, pollId);
      return jsonResult({ deleted: true, id: pollId });
    }

    case 'list_receipts': {
      const snapshot = loadTripSnapshot(db, tripId);
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
      const tagNames = new Map(snapshot.tags.map((tag) => [tag.id, tag.name]));
      const receiptId =
        typeof rawArgs.receiptId === 'string' && rawArgs.receiptId.trim()
          ? rawArgs.receiptId.trim()
          : undefined;
      const includeImage = rawArgs.includeImage === true;

      const receipts = receiptId
        ? snapshot.receipts.filter((receipt) => receipt.id === receiptId)
        : snapshot.receipts;
      if (receiptId && !receipts.length) throw new Error('Receipt not found.');

      const formatted = receipts.map((receipt) => {
        const items = snapshot.expenses
          .filter((expense) => expense.receipt_id === receipt.id)
          .map((expense) =>
            formatExpense(expense, snapshot.members, snapshot.tags, memberNames, tagNames)
          );
        const totalCents = snapshot.expenses
          .filter((expense) => expense.receipt_id === receipt.id)
          .reduce((sum, expense) => sum + expense.amount, 0);
        return {
          id: receipt.id,
          merchant: receipt.merchant,
          uploader_id: receipt.uploader_id,
          uploader_name: memberNames.get(receipt.uploader_id) ?? receipt.uploader_id,
          filename: receipt.filename,
          mime: receipt.mime,
          created: receipt.created,
          total_czk: centsToMajor(totalCents),
          item_count: items.length,
          items
        };
      });

      const extraContent: CallToolResult['content'] = [];
      let imageIncluded = false;
      if (receiptId && includeImage) {
        const target = receipts[0];
        if (target.mime.startsWith('image/')) {
          const buffer = await deps.readReceiptFile(tripId, target.id);
          extraContent.push({
            type: 'image',
            data: buffer.toString('base64'),
            mimeType: target.mime
          });
          imageIncluded = true;
        }
      }

      const buildReceiptHeader = (receipt: (typeof formatted)[number]) => {
        const { items: _items, ...header } = receipt;
        return header;
      };

      if (receiptId) {
        return jsonResult({ receipt: formatted[0], image_included: imageIncluded }, extraContent);
      }

      if (rawArgs.includeItems === false) {
        return jsonResult({
          receipts: formatted.map(buildReceiptHeader),
          items_omitted: true
        });
      }

      const fullReceiptsPayload = { receipts: formatted };
      if (rawArgs.includeItems !== true && !fits(fullReceiptsPayload)) {
        return jsonResult({
          receipts: formatted.map(buildReceiptHeader),
          items_omitted: true,
          truncated: true,
          hint: 'Receipts output exceeded size budget. Call list_receipts with receiptId to inspect items on a specific receipt.'
        });
      }

      return jsonResult(fullReceiptsPayload);
    }

    case 'update_receipt': {
      const receiptId = requireString(rawArgs.receiptId, 'receiptId', 100);
      const receipt = db
        .prepare('SELECT id,uploader_id,merchant FROM receipts WHERE id=? AND trip_id=?')
        .get(receiptId, tripId) as
        { id: string; uploader_id: string; merchant: string } | undefined;
      if (!receipt) throw new Error('Receipt not found.');

      const newMerchant =
        rawArgs.merchant !== undefined
          ? requireString(rawArgs.merchant, 'merchant', 80)
          : undefined;
      const newUploaderId =
        rawArgs.uploaderId !== undefined
          ? requireString(rawArgs.uploaderId, 'uploaderId', 100)
          : undefined;
      if (newUploaderId) assertMemberExists(db, tripId, newUploaderId);
      const updateItemsPayer = rawArgs.updateItemsPayer !== false;
      const effectiveUploaderId = newUploaderId ?? receipt.uploader_id;

      const removeItemIds: string[] = [];
      if (rawArgs.removeItemIds !== undefined) {
        if (
          !Array.isArray(rawArgs.removeItemIds) ||
          rawArgs.removeItemIds.some((entry) => typeof entry !== 'string')
        )
          throw new Error('Invalid removeItemIds.');
        removeItemIds.push(...new Set(rawArgs.removeItemIds as string[]));
      }

      const rawUpdates = rawArgs.updateItems !== undefined ? rawArgs.updateItems : [];
      if (!Array.isArray(rawUpdates)) throw new Error('Invalid updateItems.');
      const preparedUpdates = await Promise.all(
        rawUpdates.map(async (entry) => {
          if (!entry || typeof entry !== 'object') throw new Error('Invalid update item.');
          const record = entry as JsonObject;
          const expenseId = requireString(record.expenseId, 'expenseId', 100);
          const existing = db
            .prepare('SELECT * FROM expenses WHERE id=? AND receipt_id=? AND trip_id=?')
            .get(expenseId, receiptId, tripId) as Expense | undefined;
          if (!existing) throw new Error(`Receipt item ${shortId(expenseId)} not found.`);

          const title =
            record.title !== undefined ? requireString(record.title, 'title', 100) : existing.title;
          const payerId =
            record.payerId !== undefined
              ? requireString(record.payerId, 'payerId', 100)
              : existing.payer_id;
          assertMemberExists(db, tripId, payerId);
          const kind = record.kind !== undefined ? String(record.kind) : existing.kind;
          if (!['rent', 'product', 'other'].includes(kind))
            throw new Error('Choose an expense type.');
          const date = record.date !== undefined ? validDate(String(record.date)) : existing.date;
          const note =
            record.note !== undefined ? String(record.note).slice(0, 300) : existing.note;

          let amount = existing.amount;
          let inputAmount = existing.input_amount ?? existing.amount;
          let inputCurrency: 'CZK' | 'EUR' = existing.input_currency ?? 'CZK';
          if (record.amount !== undefined || record.currency !== undefined) {
            const rawAmount =
              record.amount !== undefined
                ? record.amount
                : centsToMajor(existing.input_amount ?? existing.amount);
            const converted = await deps.amountInput(
              rawAmount,
              record.currency ?? inputCurrency,
              1
            );
            if (converted.amount <= 0) throw new Error('Amount must be greater than zero.');
            amount = converted.amount;
            inputAmount = converted.input_amount;
            inputCurrency = converted.input_currency;
          }

          const explicit =
            record.shareExplicit !== undefined
              ? Boolean(record.shareExplicit)
              : record.memberIds !== undefined || record.tagIds !== undefined
                ? true
                : Boolean(existing.share_explicit);
          const { tagIds, memberIds } = validateTagsAndMembers(
            db,
            tripId,
            record.tagIds,
            record.memberIds,
            explicit
          );

          return {
            expenseId,
            title,
            amount,
            inputAmount,
            inputCurrency,
            payerId,
            kind,
            date,
            note,
            explicit,
            tagIds,
            memberIds
          };
        })
      );

      const rawAdds = rawArgs.addItems !== undefined ? rawArgs.addItems : [];
      if (!Array.isArray(rawAdds)) throw new Error('Invalid addItems.');
      const defaultTagRow = db
        .prepare('SELECT id FROM tags WHERE trip_id=? AND name=?')
        .get(tripId, receipt.merchant) as { id: string } | undefined;

      const preparedAdds = await Promise.all(
        rawAdds.map(async (entry) => {
          if (!entry || typeof entry !== 'object') throw new Error('Invalid item.');
          const record = entry as JsonObject;
          const title = requireString(record.title, 'title', 100);
          const converted = await deps.amountInput(record.amount, record.currency ?? 'CZK', 1);
          if (converted.amount <= 0) throw new Error('Amount must be greater than zero.');
          const payerId =
            record.payerId !== undefined
              ? requireString(record.payerId, 'payerId', 100)
              : effectiveUploaderId;
          assertMemberExists(db, tripId, payerId);
          const kind = record.kind !== undefined ? String(record.kind) : 'product';
          if (!['rent', 'product', 'other'].includes(kind))
            throw new Error('Choose an expense type.');
          const date = record.date !== undefined ? validDate(String(record.date)) : isoToday(now);
          const note = String(record.note ?? '').slice(0, 300);
          const { tagIds, memberIds } = validateTagsAndMembers(
            db,
            tripId,
            record.tagIds,
            record.memberIds,
            true
          );
          const resolvedTagIds = tagIds ?? (!memberIds && defaultTagRow ? [defaultTagRow.id] : []);
          return {
            expenseId: randomUUID(),
            title,
            amount: converted.amount,
            inputAmount: converted.input_amount,
            inputCurrency: converted.input_currency,
            payerId,
            kind,
            date,
            note,
            tagIds: resolvedTagIds,
            memberIds: memberIds ?? []
          };
        })
      );

      db.transaction(() => {
        if (newMerchant && newMerchant !== receipt.merchant) {
          db.prepare('UPDATE receipts SET merchant=? WHERE id=? AND trip_id=?').run(
            newMerchant,
            receiptId,
            tripId
          );
          const hasTagCollision = db
            .prepare('SELECT 1 FROM tags WHERE trip_id=? AND name=?')
            .get(tripId, newMerchant);
          if (!hasTagCollision) {
            db.prepare('UPDATE tags SET name=? WHERE trip_id=? AND name=?').run(
              newMerchant,
              tripId,
              receipt.merchant
            );
          }
        }
        if (newUploaderId) {
          db.prepare('UPDATE receipts SET uploader_id=? WHERE id=? AND trip_id=?').run(
            newUploaderId,
            receiptId,
            tripId
          );
          if (updateItemsPayer) {
            db.prepare('UPDATE expenses SET payer_id=? WHERE receipt_id=? AND trip_id=?').run(
              newUploaderId,
              receiptId,
              tripId
            );
          }
        }
        for (const expenseId of removeItemIds) {
          const result = db
            .prepare('DELETE FROM expenses WHERE id=? AND receipt_id=? AND trip_id=?')
            .run(expenseId, receiptId, tripId);
          if (!result.changes) throw new Error(`Receipt item ${shortId(expenseId)} not found.`);
        }
        for (const item of preparedUpdates) {
          db.prepare(
            'UPDATE expenses SET title=?,amount=?,payer_id=?,kind=?,note=?,date=?,input_amount=?,input_currency=?,share_explicit=? WHERE id=? AND receipt_id=? AND trip_id=?'
          ).run(
            item.title,
            item.amount,
            item.payerId,
            item.kind,
            item.note,
            item.date,
            item.inputAmount,
            item.inputCurrency,
            Number(item.explicit),
            item.expenseId,
            receiptId,
            tripId
          );
          if (item.tagIds !== undefined) {
            db.prepare('UPDATE expenses SET tag_id=? WHERE id=?').run(
              item.tagIds[0] ?? null,
              item.expenseId
            );
            db.prepare('DELETE FROM expense_tags WHERE expense_id=?').run(item.expenseId);
            for (const tagId of item.tagIds)
              db.prepare('INSERT INTO expense_tags VALUES(?,?)').run(item.expenseId, tagId);
          }
          if (item.memberIds !== undefined) {
            db.prepare('DELETE FROM expense_members WHERE expense_id=?').run(item.expenseId);
            for (const memberId of item.memberIds)
              db.prepare('INSERT INTO expense_members VALUES(?,?)').run(item.expenseId, memberId);
          }
        }
        for (const item of preparedAdds) {
          db.prepare(
            'INSERT INTO expenses(id,trip_id,title,amount,payer_id,kind,tag_id,receipt_id,note,date,input_amount,input_currency,share_explicit) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)'
          ).run(
            item.expenseId,
            tripId,
            item.title,
            item.amount,
            item.payerId,
            item.kind,
            item.tagIds[0] ?? null,
            receiptId,
            item.note,
            item.date,
            item.inputAmount,
            item.inputCurrency
          );
          for (const tagId of item.tagIds)
            db.prepare('INSERT INTO expense_tags VALUES(?,?)').run(item.expenseId, tagId);
          for (const memberId of item.memberIds)
            db.prepare('INSERT INTO expense_members VALUES(?,?)').run(item.expenseId, memberId);
        }
        assertAllocations(db, tripId);
      })();

      return executeTripTool(deps, 'list_receipts', {
        telegramUserId: rawArgs.telegramUserId,
        allowedTripIds: rawArgs.allowedTripIds,
        tripId,
        receiptId
      });
    }

    case 'delete_receipt': {
      const receiptId = requireString(rawArgs.receiptId, 'receiptId', 100);
      await deps.deleteReceipt(tripId, receiptId);
      return jsonResult({ deleted: true, id: receiptId });
    }

    case 'list_expenses': {
      const snapshot = loadTripSnapshot(db, tripId);
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
      const tagNames = new Map(snapshot.tags.map((tag) => [tag.id, tag.name]));
      const filterReceiptId = typeof rawArgs.receiptId === 'string' ? rawArgs.receiptId.trim() : '';
      const filterPayerId = typeof rawArgs.payerId === 'string' ? rawArgs.payerId.trim() : '';
      const filterKind = typeof rawArgs.kind === 'string' ? rawArgs.kind.trim() : '';
      const queryLower =
        typeof rawArgs.query === 'string' ? rawArgs.query.trim().toLowerCase() : '';
      const pagination = parsePagination(rawArgs);

      const filtered = snapshot.expenses.filter((expense) => {
        if (filterReceiptId && expense.receipt_id !== filterReceiptId) return false;
        if (filterPayerId && expense.payer_id !== filterPayerId) return false;
        if (filterKind && expense.kind !== filterKind) return false;
        if (queryLower) {
          const matchesTitle = expense.title.toLowerCase().includes(queryLower);
          const matchesNote = expense.note.toLowerCase().includes(queryLower);
          if (!matchesTitle && !matchesNote) return false;
        }
        return true;
      });

      const formatted = filtered.map((expense) =>
        formatExpense(expense, snapshot.members, snapshot.tags, memberNames, tagNames)
      );

      return jsonResult(
        paginateToBudget(
          formatted,
          pagination,
          fits,
          (slice, meta) => ({
            expenses: slice,
            ...(meta ?? {})
          }),
          'Expenses output exceeded size budget. Pass offset/limit or filter by receiptId, payerId, kind, or query.'
        )
      );
    }

    case 'save_expense': {
      const existingId =
        typeof rawArgs.expenseId === 'string' && rawArgs.expenseId.trim()
          ? rawArgs.expenseId.trim()
          : undefined;
      const existing = existingId
        ? (db.prepare('SELECT * FROM expenses WHERE id=? AND trip_id=?').get(existingId, tripId) as
            Expense | undefined)
        : undefined;
      if (existingId && !existing) throw new Error('Expense not found.');

      const title =
        rawArgs.title !== undefined ? requireString(rawArgs.title, 'title', 100) : existing?.title;
      if (!title) throw new Error('title is required.');

      const payerId =
        rawArgs.payerId !== undefined
          ? requireString(rawArgs.payerId, 'payerId', 100)
          : existing?.payer_id;
      if (!payerId) throw new Error('payerId is required.');
      assertMemberExists(db, tripId, payerId);

      const kind = rawArgs.kind !== undefined ? String(rawArgs.kind) : (existing?.kind ?? 'other');
      if (!['rent', 'product', 'other'].includes(kind)) throw new Error('Choose an expense type.');

      const date =
        rawArgs.date !== undefined
          ? validDate(String(rawArgs.date))
          : (existing?.date ?? isoToday(now));
      const note =
        rawArgs.note !== undefined ? String(rawArgs.note).slice(0, 300) : (existing?.note ?? '');
      const nightly =
        kind === 'rent' &&
        (rawArgs.nightly !== undefined
          ? Boolean(rawArgs.nightly)
          : Boolean(existing?.input_nightly));
      const nights = nightly ? ctx.trip.nights : 1;

      let amount: number;
      let inputAmount: number;
      let inputCurrency: 'CZK' | 'EUR';
      if (
        !existing ||
        rawArgs.amount !== undefined ||
        rawArgs.currency !== undefined ||
        rawArgs.nightly !== undefined
      ) {
        const rawAmount =
          rawArgs.amount !== undefined
            ? rawArgs.amount
            : existing
              ? centsToMajor(existing.input_amount ?? existing.amount)
              : undefined;
        if (rawAmount === undefined) throw new Error('amount is required.');
        const converted = await deps.amountInput(
          rawAmount,
          rawArgs.currency ?? existing?.input_currency ?? 'CZK',
          nights
        );
        if (converted.amount <= 0) throw new Error('Amount must be greater than zero.');
        amount = converted.amount;
        inputAmount = converted.input_amount;
        inputCurrency = converted.input_currency;
      } else {
        amount = existing.amount;
        inputAmount = existing.input_amount ?? existing.amount;
        inputCurrency = existing.input_currency ?? 'CZK';
      }

      let receiptId: string | null = existing?.receipt_id ?? null;
      if (rawArgs.receiptId !== undefined) {
        if (rawArgs.receiptId === null || rawArgs.receiptId === '') {
          receiptId = null;
        } else {
          const candidate = requireString(rawArgs.receiptId, 'receiptId', 100);
          if (!db.prepare('SELECT 1 FROM receipts WHERE id=? AND trip_id=?').get(candidate, tripId))
            throw new Error('Receipt not found.');
          receiptId = candidate;
        }
      }

      const explicit =
        rawArgs.shareExplicit !== undefined
          ? Boolean(rawArgs.shareExplicit)
          : rawArgs.memberIds !== undefined
            ? true
            : Boolean(existing?.share_explicit ?? false);
      const { tagIds, memberIds } = validateTagsAndMembers(
        db,
        tripId,
        rawArgs.tagIds,
        rawArgs.memberIds,
        explicit
      );

      const expenseId = existingId ?? randomUUID();
      db.transaction(() => {
        if (existing) {
          const nextTag = tagIds !== undefined ? (tagIds[0] ?? null) : existing.tag_id;
          db.prepare(
            'UPDATE expenses SET title=?,amount=?,payer_id=?,kind=?,tag_id=?,receipt_id=?,note=?,date=?,input_amount=?,input_currency=?,input_nightly=?,share_explicit=? WHERE id=? AND trip_id=?'
          ).run(
            title,
            amount,
            payerId,
            kind,
            nextTag,
            receiptId,
            note,
            date,
            inputAmount,
            inputCurrency,
            Number(nightly),
            Number(explicit),
            expenseId,
            tripId
          );
        } else {
          db.prepare(
            'INSERT INTO expenses(id,trip_id,title,amount,payer_id,kind,tag_id,receipt_id,note,date,input_amount,input_currency,input_nightly,share_explicit) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
          ).run(
            expenseId,
            tripId,
            title,
            amount,
            payerId,
            kind,
            tagIds?.[0] ?? null,
            receiptId,
            note,
            date,
            inputAmount,
            inputCurrency,
            Number(nightly),
            Number(explicit)
          );
        }
        if (tagIds !== undefined) {
          db.prepare('DELETE FROM expense_tags WHERE expense_id=?').run(expenseId);
          for (const tagId of tagIds)
            db.prepare('INSERT INTO expense_tags VALUES(?,?)').run(expenseId, tagId);
        }
        if (memberIds !== undefined) {
          db.prepare('DELETE FROM expense_members WHERE expense_id=?').run(expenseId);
          for (const memberId of memberIds)
            db.prepare('INSERT INTO expense_members VALUES(?,?)').run(expenseId, memberId);
        }
        assertAllocations(db, tripId);
      })();

      const snapshot = loadTripSnapshot(db, tripId);
      const saved = snapshot.expenses.find((entry) => entry.id === expenseId)!;
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
      const tagNames = new Map(snapshot.tags.map((tag) => [tag.id, tag.name]));
      return jsonResult({
        expense: formatExpense(saved, snapshot.members, snapshot.tags, memberNames, tagNames)
      });
    }

    case 'delete_expense': {
      const expenseId = requireString(rawArgs.expenseId, 'expenseId', 100);
      const result = db
        .prepare('DELETE FROM expenses WHERE id=? AND trip_id=?')
        .run(expenseId, tripId);
      if (!result.changes) throw new Error('Expense not found.');
      return jsonResult({ deleted: true, id: expenseId });
    }

    case 'set_expense_choice': {
      if (!ctx.memberId) throw new Error('Join this trip first.');
      const expenseId = requireString(rawArgs.expenseId, 'expenseId', 100);
      const mode = String(rawArgs.mode ?? '');
      if (!['default', 'share', 'exclude', 'full', 'extra'].includes(mode))
        throw new Error('Choose how to split.');
      if (!db.prepare('SELECT 1 FROM expenses WHERE id=? AND trip_id=?').get(expenseId, tripId))
        throw new Error('Expense not found.');
      const input =
        mode === 'extra'
          ? await deps.amountInput(rawArgs.extra, rawArgs.currency ?? 'CZK')
          : { amount: 0, input_amount: 0, input_currency: 'CZK' as const };
      if (mode === 'extra' && input.amount <= 0)
        throw new Error('Enter a positive extra contribution.');
      db.transaction(() => {
        db.prepare('DELETE FROM choices WHERE expense_id=? AND member_id=?').run(
          expenseId,
          ctx.memberId
        );
        if (mode !== 'default') {
          db.prepare(
            'INSERT INTO choices(expense_id,member_id,mode,extra,input_extra,input_currency) VALUES(?,?,?,?,?,?)'
          ).run(
            expenseId,
            ctx.memberId,
            mode,
            input.amount,
            input.input_amount,
            input.input_currency
          );
        }
        assertAllocations(db, tripId);
      })();
      return jsonResult({
        expense_id: expenseId,
        member_id: ctx.memberId,
        mode,
        extra_czk: centsToMajor(input.amount)
      });
    }

    case 'list_payments': {
      const snapshot = loadTripSnapshot(db, tripId);
      const {
        memberNames,
        balances: ledger,
        unpaid_transfers
      } = formatBalancesAndTransfers(snapshot, ctx.memberId);
      const statusFilter = String(rawArgs.status ?? 'all');
      const directionFilter = String(rawArgs.direction ?? 'all');
      const pagination = parsePagination(rawArgs);
      const formatted = snapshot.payments
        .map((payment) => formatPayment(payment, memberNames, ctx.memberId))
        .filter((payment) => {
          if (statusFilter !== 'all' && payment.status !== statusFilter) return false;
          if (directionFilter === 'incoming')
            return payment.direction_for_current_user === 'incoming';
          if (directionFilter === 'outgoing')
            return payment.direction_for_current_user === 'outgoing';
          if (directionFilter === 'mine')
            return (
              payment.direction_for_current_user === 'incoming' ||
              payment.direction_for_current_user === 'outgoing'
            );
          return true;
        });

      const currentMember = ctx.memberId
        ? { id: ctx.memberId, name: memberNames.get(ctx.memberId) ?? ctx.user.name }
        : null;

      return jsonResult(
        paginateToBudget(
          formatted,
          pagination,
          fits,
          (slice, meta) => ({
            current_member: currentMember,
            payments: slice,
            balances: ledger,
            unpaid_transfers,
            ...(meta ?? {})
          }),
          'Payments output exceeded size budget. Pass offset/limit or filter by status or direction.'
        )
      );
    }

    case 'record_payment': {
      const fromId = requireString(rawArgs.fromMemberId, 'fromMemberId', 100);
      const toId = requireString(rawArgs.toMemberId, 'toMemberId', 100);
      assertMemberExists(db, tripId, fromId);
      assertMemberExists(db, tripId, toId);
      if (fromId === toId) throw new Error('Choose two different people.');
      if (!ctx.memberId || (fromId !== ctx.memberId && toId !== ctx.memberId))
        throw new Error('You can only record payments you send or receive.');

      const amountCents = await deps.convertInput(rawArgs.amount, rawArgs.currency ?? 'CZK');
      if (amountCents <= 0) throw new Error('Enter a positive amount.');
      const date = rawArgs.date !== undefined ? validDate(String(rawArgs.date)) : isoToday(now);
      const note = String(rawArgs.note ?? '').slice(0, 200);

      const snapshot = loadTripSnapshot(db, tripId);
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));

      if (rawArgs.confirmDuplicate !== true) {
        const duplicates = snapshot.payments.filter(
          (payment) =>
            payment.from_id === fromId &&
            payment.to_id === toId &&
            payment.amount === amountCents &&
            payment.date === date
        );
        if (duplicates.length > 0) {
          return jsonResult({
            saved: false,
            duplicate_warning: true,
            message:
              'A payment with the same sender, receiver, amount, and date already exists. Ask the user to confirm before calling again with confirmDuplicate: true.',
            existing_payments: duplicates.map((payment) =>
              formatPayment(payment, memberNames, ctx.memberId)
            )
          });
        }
      }

      const paymentId = randomUUID();
      const confirmedAt = toId === ctx.memberId ? now().toISOString() : null;
      db.prepare(
        'INSERT INTO payments(id,trip_id,from_id,to_id,amount,date,note,confirmed_at) VALUES(?,?,?,?,?,?,?,?)'
      ).run(paymentId, tripId, fromId, toId, amountCents, date, note, confirmedAt);

      const payment: Payment = {
        id: paymentId,
        from_id: fromId,
        to_id: toId,
        amount: amountCents,
        date,
        note,
        confirmed_at: confirmedAt
      };
      return jsonResult({
        saved: true,
        payment: formatPayment(payment, memberNames, ctx.memberId)
      });
    }

    case 'confirm_payment': {
      const paymentId = requireString(rawArgs.paymentId, 'paymentId', 100);
      const payment = db
        .prepare(
          'SELECT id,from_id,to_id,amount,date,note,confirmed_at FROM payments WHERE id=? AND trip_id=?'
        )
        .get(paymentId, tripId) as Payment | undefined;
      if (!payment) throw new Error('Payment not found.');
      if (!ctx.memberId || payment.to_id !== ctx.memberId)
        throw new Error('Only the receiver can confirm a payment.');
      if (payment.confirmed_at !== null) throw new Error('Payment is already confirmed.');
      const confirmedAt = now().toISOString();
      const result = db
        .prepare(
          'UPDATE payments SET confirmed_at=? WHERE id=? AND trip_id=? AND confirmed_at IS NULL'
        )
        .run(confirmedAt, paymentId, tripId);
      if (!result.changes) throw new Error('Payment is already confirmed.');
      const snapshot = loadTripSnapshot(db, tripId);
      const memberNames = new Map(snapshot.members.map((member) => [member.id, member.name]));
      return jsonResult({
        confirmed: true,
        payment: formatPayment({ ...payment, confirmed_at: confirmedAt }, memberNames, ctx.memberId)
      });
    }

    case 'undo_payment': {
      const paymentId = requireString(rawArgs.paymentId, 'paymentId', 100);
      const expectedState = String(rawArgs.expectedState ?? '');
      if (expectedState !== 'pending' && expectedState !== 'paid')
        throw new Error('expectedState must be "pending" or "paid".');
      const payment = db
        .prepare('SELECT from_id,to_id,confirmed_at FROM payments WHERE id=? AND trip_id=?')
        .get(paymentId, tripId) as
        { from_id: string; to_id: string; confirmed_at: string | null } | undefined;
      if (!payment) throw new Error('Payment not found.');
      if (!ctx.memberId || (payment.from_id !== ctx.memberId && payment.to_id !== ctx.memberId))
        throw new Error('Only the sender or receiver can modify or remove a payment.');
      const actualState = payment.confirmed_at === null ? 'pending' : 'paid';
      if (expectedState !== actualState) throw new Error('Payment changed. Refresh and try again.');
      if (payment.confirmed_at === null) {
        db.prepare('DELETE FROM payments WHERE id=? AND trip_id=? AND confirmed_at IS NULL').run(
          paymentId,
          tripId
        );
        return jsonResult({ id: paymentId, action: 'deleted' });
      }
      db.prepare(
        'UPDATE payments SET confirmed_at=NULL WHERE id=? AND trip_id=? AND confirmed_at=?'
      ).run(paymentId, tripId, payment.confirmed_at);
      return jsonResult({ id: paymentId, action: 'moved_to_pending' });
    }

    default:
      throw new Error(`Unknown tool: ${toolName}`);
  }
}

export const HOUSIK_MCP_INSTRUCTIONS =
  'IDs are short: a letter for the kind and a number, such as m2 for a member, e14 for an expense, n3 for a note or q1 for a poll. Pass them exactly as Housik returned them. Housik manages shared group trips: signed notes on the trip home page, polls, shopping lists (with quantities and compound ingredients), bring lists, receipts, expenses, balances, and payments in CZK. Monetary input amounts are in major currency units (e.g. 250 or 12.50, not cents). Payments recorded by the receiver are Paid immediately; payments recorded by the sender stay Pending until confirmed by the receiver. Only the payment receiver may confirm a pending payment, and only the sender or receiver may undo or remove one. Notes are signed with their author: create or change a note only after making sure that this author personally asked for it. A long message can be split into several notes, with every code, link, phone number, Wi-Fi network and time on its own card and the rest in a text note.';

export function createHousikMcpServer(deps: HousikMcpDeps): Server {
  const server = new Server(
    { name: 'housik-mcp', version: '1.0.0' },
    { capabilities: { tools: {} }, instructions: HOUSIK_MCP_INSTRUCTIONS }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: HOUSIK_MCP_TOOLS
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = (request.params.arguments ?? {}) as JsonObject;
    try {
      return await executeHousikMcpTool(deps, request.params.name, args);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Request failed.';
      return {
        isError: true,
        content: [{ type: 'text', text: message }]
      };
    }
  });

  return server;
}

const MAX_MCP_BODY_BYTES = 2 * 1024 * 1024;

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_MCP_BODY_BYTES) throw new Error('Request body too large.');
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : undefined;
}

export async function handleHousikMcpHttpRequest(
  deps: HousikMcpDeps,
  req: IncomingMessage,
  res: ServerResponse
) {
  const pathname = new URL(req.url || '/', 'http://localhost').pathname;

  if (pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }

  if (pathname !== '/mcp') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST', 'content-type': 'text/plain' });
    res.end('Method not allowed');
    return;
  }

  let parsedBody: unknown;
  try {
    parsedBody = await readJsonBody(req);
  } catch (cause) {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32700,
          message: cause instanceof Error ? cause.message : 'Invalid JSON body.'
        },
        id: null
      })
    );
    return;
  }

  const server = createHousikMcpServer(deps);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsedBody);
  } finally {
    await server.close();
  }
}

export async function startHousikMcpHttpServer(
  deps: HousikMcpDeps,
  options: { host: string; port: number }
): Promise<{ server: HttpServer; port: number; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    void handleHousikMcpHttpRequest(deps, req, res).catch((cause) => {
      console.error('housik_mcp_error', cause);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{"error":"Internal server error"}');
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;
  return {
    server,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}
