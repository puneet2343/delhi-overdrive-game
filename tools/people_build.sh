#!/bin/bash
# Build every person model the game uses from data/sketchfab_raw into public/assets/models/people (Blender 5.3, Node).
# Usage: bash tools/people_build.sh <workDir> [name ...]     (no names = all)
# A name "x:donor" is rigged first from donor's prepared skeleton (tools/people_rig.py), e.g. pf_sunny:w_modern.
W="$1"; shift; mkdir -p "$W" public/assets/models/people
B="/c/Program Files/Blender Foundation/Blender 5.3/blender.exe"
ALL="p_khaki m_suit m_kurta_white m_pathani w_modern w_office w_saree_dk w_saree_pink2 m_cas m_fat m_hood m_sung m_tee m_teen
pf_sunny:w_modern p_sunny:p_khaki p_ips:p_khaki w_saree_red:w_saree_pink2 w_saree_teal:w_saree_pink2"
for item in ${@:-$ALL}; do
  n=${item%%:*}; d=${item#*:}; src="data/sketchfab_raw/$n.glb"
  if [ "$d" != "$item" ]; then
    "$B" -b --factory-startup -P tools/people_rig.py -- "$src" "$W/$d.raw.glb" "$W/$n.rig.glb" > "$W/$n.rig.log" 2>&1
    grep -h "^RIG\|^arm\|Error" "$W/$n.rig.log" | cut -c1-140; src="$W/$n.rig.glb"
  fi
  "$B" -b --factory-startup -P tools/people_prep.py -- "$src" "$W/$n.raw.glb" 18000 2048 > "$W/$n.log" 2>&1
  grep -h "^PREP\|Error" "$W/$n.log" | cut -c1-100
  node tools/people_finish.mjs "$W/$n.raw.glb" "public/assets/models/people/$n.glb" 16000 | tr '\n' ' '; echo
done
# spine bones named in chain order (some sources count down from the chest)
node tools/people_fixspine.mjs
