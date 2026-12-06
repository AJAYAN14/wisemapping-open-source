import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../../api/_core/api';
import {
  broadcastMapUpdate,
  deriveMapSyncChannel,
  getRealtimeClientConfig,
} from '../../api/_core/lib/realtime';
import {
  InMemoryMindmapRepo,
  TEST_JWT_SECRET,
  TEST_OWNER_UID,
  signTestJwt,
} from '../contract/test-helpers';

describe('Supabase Realtime map sync helpers and API routes', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    delete process.env.ALLOWED_EMAIL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('derives deterministic per-owner and per-map channels', () => {
    const c1 = deriveMapSyncChannel(TEST_OWNER_UID, 42);
    const c2 = deriveMapSyncChannel(TEST_OWNER_UID, 42);
    const cOtherMap = deriveMapSyncChannel(TEST_OWNER_UID, 43);
    const cOtherOwner = deriveMapSyncChannel('00000000-0000-4000-8000-000000000099', 42);

    expect(c1).toBe(c2);
    expect(c1).toMatch(/^wm-map-42-[0-9a-f]{16}$/);
    expect(cOtherMap).not.toBe(c1);
    expect(cOtherOwner).not.toBe(c1);
  });

  it('returns null client config when Supabase env vars are missing and never exposes service role key', () => {
    expect(getRealtimeClientConfig(TEST_OWNER_UID, 10)).toBeNull();

    process.env.SUPABASE_URL = 'https://example.supabase.co/';
    process.env.SUPABASE_ANON_KEY = 'anon-public-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'super-secret-service-role';

    const cfg = getRealtimeClientConfig(TEST_OWNER_UID, 10);
    expect(cfg).toEqual({
      url: 'https://example.supabase.co',
      anonKey: 'anon-public-key',
      channel: deriveMapSyncChannel(TEST_OWNER_UID, 10),
    });
    expect(JSON.stringify(cfg)).not.toContain('super-secret-service-role');
  });

  it('broadcasts map_updated payload via Supabase Realtime REST API and absorbs errors', async () => {
    const missingOk = await broadcastMapUpdate(TEST_OWNER_UID, {
      mapId: 1,
      version: 2,
      updatedAt: '2026-12-06T00:00:00.000Z',
    });
    expect(missingOk).toBe(false);

    const fetchSpy = vi.fn(async () => new Response('', { status: 202 }));
    const ok = await broadcastMapUpdate(
      TEST_OWNER_UID,
      {
        mapId: 7,
        version: 5,
        updatedAt: '2026-12-06T00:00:00.000Z',
        clientId: 'client-123',
      },
      fetchSpy as unknown as typeof fetch,
      {
        SUPABASE_URL: 'https://example.supabase.co/',
        SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      },
    );

    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('https://example.supabase.co/realtime/v1/api/broadcast');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['apikey']).toBe('srv-key');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer srv-key');
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [
        {
          topic: deriveMapSyncChannel(TEST_OWNER_UID, 7),
          event: 'map_updated',
          payload: {
            mapId: 7,
            version: 5,
            updatedAt: '2026-12-06T00:00:00.000Z',
            clientId: 'client-123',
          },
        },
      ],
    });

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failingFetch = vi.fn(async () => {
      throw new Error('network error');
    });
    const failedOk = await broadcastMapUpdate(
      TEST_OWNER_UID,
      { mapId: 7, version: 6, updatedAt: '2026-12-06T00:00:00.000Z' },
      failingFetch as unknown as typeof fetch,
      {
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'srv-key',
      },
    );
    expect(failedOk).toBe(false);
  });

  it('serves GET /maps/{id}/sync and broadcasts on PUT /maps/{id}/document without blocking saves', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret';

    const repo = new InMemoryMindmapRepo();
    const handler = createApiHandler({ repo });
    const token = await signTestJwt();

    const createRes = await handler(
      new Request('http://localhost:8888/api/restful/maps?title=RealtimeTest', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/xml',
        },
        body: '<map name="RealtimeTest" version="tango"><topic central="true" text="Root" id="1"/></map>',
      }),
    );
    expect(createRes.status).toBe(201);
    const mapId = Number(createRes.headers.get('ResourceId'));

    const syncRes = await handler(
      new Request(`http://localhost:8888/api/restful/maps/${mapId}/sync`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      }),
    );
    expect(syncRes.status).toBe(200);
    expect(syncRes.headers.get('X-Mindmap-Version')).toBe('1');
    expect(syncRes.headers.get('Cache-Control')).toBe('no-store');
    const syncJson = (await syncRes.json()) as {
      mapId: number;
      version: number;
      lastModificationTime: string;
      realtime: { url: string; anonKey: string; channel: string } | null;
    };
    expect(syncJson.mapId).toBe(mapId);
    expect(syncJson.version).toBe(1);
    expect(syncJson.realtime).toEqual({
      url: 'https://example.supabase.co',
      anonKey: 'anon-key',
      channel: deriveMapSyncChannel(TEST_OWNER_UID, mapId),
    });
    expect(JSON.stringify(syncJson)).not.toContain('service-role-secret');

    const broadcastCalls: Array<{ url: string; body: string }> = [];
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      broadcastCalls.push({ url: String(input), body: String(init?.body ?? '') });
      return new Response('', { status: 500 });
    }) as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const putRes = await handler(
      new Request(`http://localhost:8888/api/restful/maps/${mapId}/document?minor=true`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Mindmap-Version': '1',
          'X-WiseMapping-Client-Id': 'desktop-client-9',
        },
        body: JSON.stringify({
          id: String(mapId),
          xml: '<map name="RealtimeTest" version="tango"><topic central="true" text="Updated" id="1"/></map>',
          properties: '{"zoom":0.8}',
          version: 1,
        }),
      }),
    );

    expect(putRes.status).toBe(204);
    expect(putRes.headers.get('X-Mindmap-Version')).toBe('2');
    expect(broadcastCalls).toHaveLength(1);
    expect(broadcastCalls[0]!.url).toBe('https://example.supabase.co/realtime/v1/api/broadcast');
    const sent = JSON.parse(broadcastCalls[0]!.body) as {
      messages: Array<{ topic: string; event: string; payload: Record<string, unknown> }>;
    };
    expect(sent.messages[0]).toMatchObject({
      topic: deriveMapSyncChannel(TEST_OWNER_UID, mapId),
      event: 'map_updated',
      payload: {
        mapId,
        version: 2,
        clientId: 'desktop-client-9',
      },
    });
  });
});
