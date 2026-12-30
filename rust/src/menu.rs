//! Local Sleep Mode theme. Use the actual client resource format, not a loader-specific version table.
use crate::{error::Res, game::Play, util::write_atomic, versions};
use serde_json::{json, Value};
use std::{fs, io::{Cursor, Read, Write}, path::Path};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const FILE: &str = "SleepMode-Nightfall-v1.zip";
const WINTER: &[u8] = include_bytes!("../../menu/winter.png");
const TEXTURES: &[u8] = include_bytes!("../../menu/textures.zip");

fn format(root: &Path, mc: &str) -> Option<(u64,u64)> {
    let mut jar = ZipArchive::new(fs::File::open(versions::jar_path(root,mc)).ok()?).ok()?;
    let data: Value = serde_json::from_reader(jar.by_name("version.json").ok()?.take(65536)).ok()?;
    let pack = &data["pack_version"];
    Some((pack["resource_major"].as_u64().or_else(||pack["resource"].as_u64()).or_else(||pack.as_u64())?,
        pack["resource_minor"].as_u64().unwrap_or(0)))
}

fn legacy(mc: &str) -> Option<(u64,u64)> {
    if !mc.starts_with("1.") {return None}
    let mut parts = mc.split('.').skip(1);
    let minor: u32 = parts.next()?.parse().ok()?;
    let patch: u32 = parts.next().unwrap_or("0").parse().ok()?;
    Some((match minor {
        6..=8 => 1, 9..=10 => 2, 11..=12 => 3, 13..=14 => 4,
        15 => 5, 16 if patch<2 => 5, 16 => 6, 17 => 7, 18 => 8, 19 if patch<3 => 9,
        19 if patch==3 => 12, 19 => 13, _ => return None,
    },0))
}

fn pack(major:u64,minor:u64) -> Res<Vec<u8>> {
    let mut src=ZipArchive::new(Cursor::new(TEXTURES))?;
    let mut out=ZipWriter::new(Cursor::new(Vec::new()));
    let opt=SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let mut data=json!({"pack":{"pack_format":major,"description":"Sleep Mode / Nightfall"}});
    if major>=65 {
        data["pack"]["min_format"]=json!([major,minor]);
        data["pack"]["max_format"]=json!([major,minor]);
    }
    out.start_file("pack.mcmeta",opt)?;
    out.write_all(&serde_json::to_vec(&data)?)?;
    out.start_file("assets/minecraft/textures/gui/title/background/panorama_overlay.png",opt)?;
    out.write_all(WINTER)?;
    out.start_file("assets/minecraft/texts/splashes.txt",opt)?;
    out.write_all(b" \n")?;
    if major>=4 {
        out.start_file("assets/minecraft/lang/ru_ru.json",opt)?;
        out.write_all(&serde_json::to_vec(&json!({"menu.singleplayer":"МОИ МИРЫ","menu.multiplayer":"ИГРАТЬ ПО СЕТИ"}))?)?;
    } else {
        out.start_file(if major==3 {"assets/minecraft/lang/ru_ru.lang"} else {"assets/minecraft/lang/ru_RU.lang"},opt)?;
        out.write_all("menu.singleplayer=МОИ МИРЫ\nmenu.multiplayer=ИГРАТЬ ПО СЕТИ\n".as_bytes())?;
    }
    let mut include=|key:&str,target:&str|->Res<()>{
        let mut file=src.by_name(&format!("{key}.png"))?;
        out.start_file(format!("assets/minecraft/textures/gui/{target}.png"),opt)?;
        std::io::copy(&mut file,&mut out)?;
        Ok(())
    };
    for name in ["minecraft","minceraft"] {
        include(if major>=13 {"logo"}else{"legacy"},&format!("title/{name}"))?;
    }
    include("empty","title/edition")?;
    if major>=18 {
        for name in ["button","button_disabled","button_highlighted"] {
            include(name,&format!("sprites/widget/{name}"))?;
        }
    }
    for i in 0..6 {
        include(&format!("panorama_{i}"),&format!("title/background/panorama_{i}"))?;
    }
    if major>=18 {
        for name in ["button","button_disabled","button_highlighted"] {
            out.start_file(format!("assets/minecraft/textures/gui/sprites/widget/{name}.png.mcmeta"),opt)?;
            let scale=json!({"gui":{"scaling":{"type":"nine_slice","width":200,"height":20,"border":8}}});
            out.write_all(&serde_json::to_vec(&scale)?)?;
        }
    }
    Ok(out.finish()?.into_inner())
}

// Only edit the resourcePacks list. Preserve unknown lines, user pack order and CRLF.
fn options(text:&str, selected:Option<&str>) -> Res<String> {
    let mut result=String::new();
    let mut found=false;
    for line in text.split_inclusive('\n') {
        if let Some(raw)=line.strip_prefix("resourcePacks:") {
            found=true;
            let mut list:Vec<String>=serde_json::from_str(raw.trim())?;
            list.retain(|s|s!=FILE && s.strip_prefix("file/")!=Some(FILE));
            if let Some(id)=selected {list.push(id.into());}
            result.push_str("resourcePacks:");
            result.push_str(&serde_json::to_string(&list)?);
            result.push_str(&raw[raw.trim_end().len()..]);
        } else {result.push_str(line);}
    }
    if !found && selected.is_some() {
        if !result.is_empty() && !result.ends_with('\n'){result.push('\n');}
        result.push_str(&format!("resourcePacks:{}\n",json!([selected])));
    }
    Ok(result)
}

pub fn prepare(root:&Path,dir:&Path,p:&Play,jvm:&mut Vec<String>)->Res<()> {
    let file=dir.join("options.txt");
    let old=match fs::read_to_string(&file){
        Ok(t)=>t,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>String::new(),Err(e)=>return Err(e.into())
    };
    let path=dir.join("resourcepacks").join(FILE);
    if p.disable_menu {
        if old.contains(FILE){
            let next=options(&old,None)?;
            if next!=old{write_atomic(&file,next.as_bytes())?;}
        }
        return Ok(())
    }
    let Some((major,minor))=format(root,&p.version).or_else(||legacy(&p.version)) else{return Ok(())};
    let id=if major<4{FILE.to_string()}else{format!("file/{FILE}")};
    let next=options(&old,Some(&id))?;
    let bytes=pack(major,minor)?;
    if fs::read(&path).ok().as_ref()!=Some(&bytes){write_atomic(&path,&bytes)?;}
    if next!=old{write_atomic(&file,next.as_bytes())?;}
    if p.loader!="fabric" || jvm.iter().any(|a|a.starts_with("-Dfabric.addMods=")){return Ok(())}
    let module: &[u8]=match p.version.as_str(){
        "1.21.1"=>include_bytes!("../../menu/21.jar"),
        "26.3"=>include_bytes!("../../menu/26.jar"),
        "26.4"|"26.4.1"=>include_bytes!("../../menu/264.jar"),
        _=>return Ok(())
    };
    let mods=dir.join("mods");
    if crate::util::ls(&mods).iter().any(|name|{
        let n=name.to_ascii_lowercase();
        n.ends_with(".jar") && ["fancymenu","custommainmenu","sleep-menu","sleep_mode_menu"].iter().any(|k|n.contains(k))
    }) {return Ok(())}
    let jar=root.join("cache/sleep-menu").join(format!("nightfall-{}.jar",p.version));
    if fs::read(&jar).as_deref().ok()!=Some(module){write_atomic(&jar,module)?;}
    jvm.push(format!("-Dfabric.addMods={}",jar.display()));
    Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn reversible(){
        let old="foo:true\r\nresourcePacks:[\"vanilla\",\"file/Test.zip\"]\r\nlang:ru_ru\r\n";
        let id=format!("file/{FILE}");
        let enabled=options(old,Some(&id)).unwrap();
        assert_eq!(options(&enabled,Some(&id)).unwrap(),enabled);
        assert_eq!(options(&enabled,None).unwrap(),old);
        assert!(options("resourcePacks:broken",Some(FILE)).is_err());
    }
    #[test]fn archive(){
        for n in [1,3,6,13,34,97]{
            let mut zip=ZipArchive::new(Cursor::new(pack(n,1).unwrap())).unwrap();
            let meta:Value=serde_json::from_reader(zip.by_name("pack.mcmeta").unwrap()).unwrap();
            assert_eq!(meta["pack"]["pack_format"],n);
            assert_eq!(zip.by_name("assets/minecraft/textures/gui/sprites/widget/button.png").is_ok(),n>=18);
        }
    }
}
