import { routeHandler } from './_lib/dispatch.js';
import create from './_handlers/rooms/create.js';
import join from './_handlers/rooms/join.js';
import state from './_handlers/rooms/state.js';
import start from './_handlers/rooms/start.js';
import leave from './_handlers/rooms/leave.js';

export default routeHandler({ create, join, state, start, leave });
