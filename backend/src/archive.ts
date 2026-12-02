import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BadRequestException, Body, Controller, ForbiddenException, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { parse } from './auth';

const id = z.string().regex(/^\d{1,40}$/);
const archiveDto = z.strictObject({
  shopid: id,
  itemid: id,
  star: z.number().int().min(0).max(5),
  ratings: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
});

@Controller('reviews') @ApiTags('review archive')
export class ArchiveController {
  @Post('archive') @HttpCode(201)
  async archive(@Headers('origin') origin: string | undefined, @Body() body: unknown) {
    // The collector is a local development tool. Its extension ID is the only allowed browser origin.
    if (!process.env.COLLECTOR_EXTENSION_ID || origin !== `chrome-extension://${process.env.COLLECTOR_EXTENSION_ID}`)
      throw new ForbiddenException('Collector extension origin required');
    const payload = parse(archiveDto, body);
    if (payload.ratings.some(r => String(r.shopid) !== payload.shopid || String(r.itemid) !== payload.itemid ||
      !/^\d{1,40}$/.test(String(r.cmtid)) || (payload.star !== 0 && r.rating_star !== payload.star)))
      throw new BadRequestException('Rating product, ID or star filter does not match');
    const folder = process.env.RECEIVED_DIR ?? join(process.cwd(), 'received');
    await mkdir(folder, { recursive: true });
    const filename = `${payload.itemid}_${payload.star ? `${payload.star}star_` : ''}${Date.now()}_${randomUUID()}.json`;
    await writeFile(join(folder, filename), JSON.stringify(payload, null, 2), { encoding: 'utf8', flag: 'wx' });
    return { saved: payload.ratings.length, filename };
  }
}
