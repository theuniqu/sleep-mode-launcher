import { expect, test } from 'vitest'
import { guideCatalog, filterGuideCatalog, HOUSEGUIDE } from '../src/shared/houseguide'
import type { Instance, VersionEntry } from '../src/shared/ipc'

test('all bundled releases are available offline, only native builds offer installation', () => {
  const rows = guideCatalog([], [])
  expect(rows.length).toBeGreaterThanOrEqual(105)
  expect(rows.find(r => r.id === '1.0')).toBeDefined()
  expect(rows.find(r => r.id === '26.4.1')).toBeDefined()
  expect(filterGuideCatalog(rows, '', 'mod').map(v => v.id)).toEqual(['1.21.1', '1.12.2'])
  expect(filterGuideCatalog(rows, ' Forge  1.12 ', 'release').map(v => v.id)).toEqual(['1.12.2'])
  expect(filterGuideCatalog(rows, 'fabric', 'mod').map(v => v.id)).toEqual(['1.21.1'])
})

test('live additions, snapshots and duplicate versions', () => {
  const versions: VersionEntry[] = [
    { id: 'future', type: 'release', releaseTime: '' },
    { id: '1.12.2', type: 'release', releaseTime: '' },
    { id: 'preview', type: 'snapshot', releaseTime: '' }
  ]
  const rows = guideCatalog(versions.concat(versions), [])
  expect(filterGuideCatalog(rows, 'preview', 'all')).toHaveLength(1)
  expect(filterGuideCatalog(rows, 'preview', 'release')).toHaveLength(0)
  expect(rows[0]?.id).toBe('future')
  expect(rows[0]?.build).toBeUndefined()
  expect(rows.filter(v => v.id === '1.12.2')).toHaveLength(1)
})

test('a same-name instance with the wrong loader is not selected', () => {
  const valid = { ...HOUSEGUIDE[0], id: 'valid' } as Instance
  const wrong = { ...valid, loader: 'vanilla', id: 'wrong' } as Instance
  const find = (list: Instance[]) => guideCatalog([], list).find(v => v.id === valid.mc)?.installed
  expect(find([wrong])).toBeUndefined()
  expect(find([wrong, valid])).toBe(valid)
})
