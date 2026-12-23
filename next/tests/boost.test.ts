import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { boostIfWeak, PROFILES } from '../src/main/engine/instances'

const tmp: string[] = []
afterEach(() => { for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })

describe('автобуст для слабого компьютера', () => {
  it('слабый ПК и профиль не выбран — пишет лёгкие настройки, остальные строки options.txt не трогает', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-boost-')); tmp.push(root)
    fs.mkdirSync(path.join(root, 'instances', 'i1'), { recursive: true })
    fs.writeFileSync(path.join(root, 'instances', 'i1', 'options.txt'), 'fov:0.5\nrenderDistance:16\n')
    expect(boostIfWeak(root, { id: 'i1' }, true)).toBe(true)
    const t = fs.readFileSync(path.join(root, 'instances', 'i1', 'options.txt'), 'utf8')
    expect(t).toContain('fov:0.5'); expect(t).toContain(`renderDistance:${PROFILES.low.renderDistance}`)
  })
  it('мощный ПК или профиль уже выбран — ничего не меняет', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sml-boost-')); tmp.push(root)
    expect(boostIfWeak(root, { id: 'i1' }, false)).toBe(false)
    expect(boostIfWeak(root, { id: 'i1', gfx: 'max' }, true)).toBe(false)
    expect(fs.existsSync(path.join(root, 'instances'))).toBe(false)
  })
})
