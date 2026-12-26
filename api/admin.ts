import { routeHandler } from './_lib/dispatch';
import backfillImages from './_handlers/admin/backfill-images';
import cleanup from './_handlers/admin/cleanup';

export default routeHandler({ 'backfill-images': backfillImages, cleanup });
