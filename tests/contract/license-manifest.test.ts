import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const sha256 = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');

type ReuseEntry = {
  id: string;
  kind?: string;
  source?: { path?: string; sha256?: string | null; files?: Array<{ path?: string; sha256?: string }> };
  destination?: string;
  destination_sha256?: string | null;
  status?: string;
  license?: string;
  grant?: string | null;
  verified_build?: string;
};

type Candidate = { source_sha256: string | null; license: string | null; grant: string | null; included_in_runtime: boolean };
const unresolvedRuntimeSources = (items: Candidate[]) => items.filter((item) => item.included_in_runtime && (!item.source_sha256 || !item.license || item.license === 'unresolved' || !item.grant));

describe('license and provenance manifests', () => {
  it('unresolved_sources_cannot_enter_runtime', () => {
    const completeCandidate: Candidate[] = [{ source_sha256: 'a'.repeat(64), license: 'MIT', grant: 'MIT license text', included_in_runtime: true }];
    expect(unresolvedRuntimeSources(completeCandidate)).toEqual([]);
    const unresolved = [...completeCandidate, { source_sha256: null, license: 'unresolved', grant: null, included_in_runtime: true }];
    expect(unresolvedRuntimeSources(unresolved)).toHaveLength(1);
    const excludedUnresolved: Candidate[] = [{ source_sha256: null, license: 'unresolved', grant: null, included_in_runtime: false }];
    expect(unresolvedRuntimeSources(excludedUnresolved)).toEqual([]);

    const closure = readJson<{ status: string; distribution_gate: string; excluded_or_unresolved: string[] }>('docs/legal/runtime-closure.json');
    const register = readJson<{ entries: ReuseEntry[]; policy: { unresolved_or_incomplete: string } }>('docs/legal/reuse-register.json');
    expect(closure.distribution_gate).toMatch(/blocked/i);
    expect(closure.excluded_or_unresolved.length).toBeGreaterThan(0);
    expect(register.policy.unresolved_or_incomplete).toMatch(/must not/i);
    expect(register.entries.some((entry) => entry.status?.match(/incomplete|pending|origin-reference/i))).toBe(true);
  });

  it('tracked_reuse_hashes_match_the_declared_destination', () => {
    const register = readJson<{ entries: ReuseEntry[] }>('docs/legal/reuse-register.json');
    for (const entry of register.entries) {
      if (entry.verified_build) continue;
      if (!entry.destination || !entry.destination_sha256 || entry.destination.includes('multiple ')) continue;
      expect(sha256(entry.destination), entry.id).toBe(entry.destination_sha256);
    }
  });

  it('legacy_view_mappings_are_scoped_to_the_verified_build', () => {
    const register = readJson<{ entries: ReuseEntry[] }>('docs/legal/reuse-register.json');
    const views = register.entries.filter((entry) => entry.verified_build === '1.0.0-dev.173');
    expect(views).toHaveLength(12);
    for (const entry of views) {
      expect(entry.destination, entry.id).toMatch(/^src\/lib\/ui\//);
      expect(entry.destination_sha256, entry.id).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.source?.sha256, entry.id).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.status, entry.id).toBe('mapped-in-dev.173');
    }
  });

  it('eq_reference_has_source_recording_hashes_and_reproduced_output_hash', () => {
    const register = readJson<{ entries: ReuseEntry[] }>('docs/legal/reuse-register.json');
    const entry = register.entries.find((item) => item.id === 'eq-audio:reference-jackson');
    expect(entry?.source?.path).toContain('free-spoken-digit-dataset');
    expect(entry?.source?.sha256).toBeUndefined();
    expect(entry?.status).toBe('source-and-output-bytes-reproduced-in-dev.173');
    const hashes = entry?.source?.files ?? [];
    expect(hashes).toHaveLength(5);
    for (const file of hashes) expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(sha256('static/audio/eq-reference.wav')).toBe('247c48ef1b76c2d0825c2b320a3232a29a651d2d62d3f7269bffaacc24973102');
  });

  it('mapped_reuse_sources_have_origin_hashes_and_incomplete_mappings_stay_explicit', () => {
    const register = readJson<{ entries: ReuseEntry[] }>('docs/legal/reuse-register.json');
    const mappedSources = register.entries.filter((entry) => entry.kind === 'source');
    expect(mappedSources.length).toBeGreaterThan(0);
    for (const entry of mappedSources) {
      expect(entry.source?.path, entry.id).toBeTruthy();
      expect(entry.source?.sha256, entry.id).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.destination, entry.id).toBeTruthy();
      expect(entry.destination_sha256, entry.id).toMatch(/^[a-f0-9]{64}$/);
    }

    const unresolvedFtx = register.entries.filter((entry) => entry.id.startsWith('ftx-output:'));
    expect(unresolvedFtx).toHaveLength(2);
    const loader = unresolvedFtx.find((entry) => entry.id === 'ftx-output:codec.js');
    expect(loader?.kind).toBe('source');
    expect(loader?.status).toBe('direct-source-is-the-served-loader');
    expect(loader?.source?.path).toBe('static/ftx/codec.js');
    const wasm = unresolvedFtx.find((entry) => entry.id === 'ftx-output:codec.wasm');
    expect(wasm?.status).toMatch(/source-mapped-and-rebuilt-for-dev\.229/);
    expect(wasm?.status).toMatch(/transitive Zig\/WASI SDK obligations open/);

    const photos = register.entries.filter((entry) => entry.kind === 'photograph');
    expect(photos).toHaveLength(3);
    for (const entry of photos) {
      expect((entry as ReuseEntry & { source_sha256?: string }).source_sha256, entry.id).toMatch(/^[a-f0-9]{64}$/);
      expect(entry.status, entry.id).toMatch(/pixel-match/);
    }
  });

  it('candidate_excludes_demo_media_records', () => {
    const register = readJson<{ entries: ReuseEntry[] }>('docs/legal/reuse-register.json');
    expect(register.entries.some((entry) => entry.id.startsWith('demo-air:'))).toBe(false);
    expect(register.entries.some((entry) => entry.destination?.startsWith('static/demo-media/'))).toBe(false);
  });

  it('webdeck_icon_origin_and_project_license_are_recorded', () => {
    const register = readJson<{ entries: Array<ReuseEntry & { license?: string; destinations?: Array<{ path: string; sha256: string }> }> }>('docs/legal/reuse-register.json');
    const icon = register.entries.find((entry) => entry.id === 'app-icon:webdeck-991a');
    expect(icon?.source?.path).toBe('static/icons/webdeck.svg');
    expect(icon?.source?.sha256).toBe(sha256('static/icons/webdeck.svg'));
    expect(icon?.license).toBe('GPL-3.0-only');
    expect(icon?.destinations).toHaveLength(2);
    for (const asset of icon?.destinations ?? []) {
      expect(sha256(asset.path)).toBe(asset.sha256);
    }
  });

  it('owner_rights_declaration_does_not_extend_to_go_runtime', () => {
    const closure = readJson<{ generated_components: Array<{ name: string; owner_code_rights_reference?: string; owner_rights_excludes?: string[]; status: string }> }>('docs/legal/runtime-closure.json');
    const go = closure.generated_components.find((component) => component.name === 'Go js/wasm modem');
    expect(go?.owner_code_rights_reference).toContain('#lc09-owner-declaration-2026-12-05');
    expect(go?.owner_rights_excludes).toContain('Go SDK and standard library');
    expect(go?.status).toMatch(/SDK exact distribution\/license closure.*pending/i);
  });

  it('exact_profile_does_not_authorize_a_different_wasm_wrapper', () => {
    const closure = readJson<{ generated_components: Array<{ name: string; status: string; profile: string }> }>('docs/legal/runtime-closure.json');
    const go = closure.generated_components.find((component) => component.name === 'Go js/wasm modem');
    expect(go?.profile).toContain('GOOS=js GOARCH=wasm');
    expect(go?.status).toMatch(/pending/i);
    expect(JSON.stringify(closure)).not.toContain('PCM-to-browser wrapper approved');
  });

  it('production_client_dependencies_have_license_and_notice_evidence', () => {
    const closure = readJson<{ javascript_client_bundle: { bundled_third_party_packages: Array<{ name: string; version: string; declared_license: string; bundled_modules: Array<{ path: string; sha256: string }>; license_notice_files: Array<{ filename: string; sha256: string }> }> } }>('docs/legal/runtime-closure.json');
    const packages = closure.javascript_client_bundle.bundled_third_party_packages;
    expect(packages.length).toBeGreaterThan(0);
    for (const pkg of packages) {
      expect(pkg.name).toBeTruthy();
      expect(pkg.version).toBeTruthy();
      expect(pkg.declared_license).not.toBe('not-stated');
      expect(pkg.bundled_modules.length).toBeGreaterThan(0);
      expect(pkg.license_notice_files.length, pkg.name).toBeGreaterThan(0);
      for (const module of pkg.bundled_modules) expect(module.sha256).toMatch(/^[a-f0-9]{64}$/);
      for (const notice of pkg.license_notice_files) expect(notice.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});
