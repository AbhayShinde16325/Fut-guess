import { routeHandler } from './_lib/dispatch.js';
import backfillImages from './_handlers/admin/backfill-images.js';
import cleanup from './_handlers/admin/cleanup.js';

export default routeHandler({ 'backfill-images': backfillImages, cleanup });
