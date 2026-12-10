# New Parliament House (Sansad Bhavan), Central Vista: modeller brief

Researched 10 Dec 2026. Written facts only. No images or map data were copied.
**[S#]** means the number is sourced (see the list at the end). **[E]** means it is estimated.
Game coordinates (m, origin India Gate, +x east, +z south) come from our own OSM-built `public/map.json` (© OpenStreetMap contributors).

## 1. Site and footprint

- **Address:** Plot 118, Rafi Marg, in the Parliament House Estate. It sits between Red Cross Road and Raisina Road, next to the old Parliament [S3][S9].
- **Plan:** an equilateral-looking triangle. Its shape follows a triangular plot [S2][S5].
- **Orientation [E, derived from OSM inner outlines]:**
  - The flat **west side faces the old Parliament** (Samvidhan Sadan). Makar Dwar on this side "faces the old Parliament" [S1][S6].
  - One **corner points east**, towards Rafi Marg / Rotary 45, where Red Cross Road and Raisina Road meet.
  - The **NE side runs parallel to Red Cross Road** (about 30° north of west). The **SE side runs parallel to Raisina Road**. Sansad Marg ends just north-east of the old building.
  - In game space, the building centre (the Constitution Hall) is at about **x -1905, z -464**. The OSM outlines put the Lok Sabha at (-1920,-509) in the NW wing and the Rajya Sabha at (-1927,-421) in the SW wing.
  - **Note:** the current `landmarks.ts` puts it at (-1960,-420) with a side of only about 114 m. Move and enlarge it.
- **Areas:**
  - Total floor area: **64,500 m²** [S3][S5][S8]. Wikipedia instead calls this the plot area [S1].
  - Built footprint: **20,866 m²** [S1].
  - Open-sky courtyard: **about 2,000 m²** [S1].
  - Tata gives 75,000 m² total [S2].
- **Side length:** no source gives it. Use **about 210 m per side with corners chamfered about 15–20 m [E]**. That gives about 20,000 m², matching the footprint.
- **Floors:** **4 storeys** [S1][S3]. PIB says 3 storeys above ground [S4], so read it as ground + 2 upper + a VVIP basement [S8].
- **Heights:**
  - Main parapet: **about 21 m** [S3].
  - Constitution Hall inside: **about 30 m tall** [S2]. Its raised roof reaches about 33 m [E].
  - Top of the emblem: **39.6 m** [S1]. This matches the old building's overall height [S2].
- **Plinth:** **about 1.5–2 m** red-stone podium with broad steps at the entrances [E].
- **Roof:** flat, with a parapet. It has no dome; the raised Constitution Hall block at the centre carries the emblem [S10]. A small courtyard light well sits in the east wing [E].
- **National Emblem:**
  - Four Ashokan lions, cast **bronze** [S3][S10].
  - **6.5 m tall** and **9,500 kg** [S10].
  - Sits on a steel frame weighing **about 6,500 kg** [S10].
  - Placed on the roof of the Central Foyer and assembled from over 150 parts [S10].
  - Colour: dark bronze-brown [E].

## 2. Facade

- **Stone:**
  - Red and white (beige/buff) sandstone, chosen to match the old Parliament and the Central Vista buildings [S1][S2][S9].
  - The sandstone comes from **Sarmathura, Dholpur (Rajasthan)** [S7].
  - Red **Lakha granite (Jaisalmer)** is used inside and outside [S7].
- **Colour bands [E, typical Lutyens/Baker language]:**
  - Red sandstone on the plinth, the ground-storey base and the bands at each floor line.
  - Beige/buff sandstone on the upper wall faces, columns and jalis.
  - A red band under the cornice.
- **Openings:** stone **jali** screens over deep-set windows [S5] (wording from a secondary source), in a regular grid with about 1,700 doors and windows in all [S2].
  - Model a rhythm of square-section buff columns or pilasters, **about 4.5–5 m apart, two storeys high** [E]. The rhythm echoes the old colonnade [S2].
  - Fill the bays with jali panels and put plain red spandrels between floors [E].
- **Cornice:** a strong projecting cornice / chhajja at the 21 m parapet, plus a lighter one at mid-height [E].
- **Chhatris:** not confirmed by any source. Leave them out, or add small ones at the corners only if Puneet wants them.
- **Storeys from outside:** base (red) + 2-storey colonnaded band (buff) + attic storey behind the cornice (buff with red trim) [E].
- **Night lighting:** warm white uplighting on the columns, with a spotlit emblem. On national days the facade is lit in the tricolour [E].

## 3. Entrances

There are six entrances: three ceremonial and three public [S2][S9].
- The three ceremonial gates are named **Gyan Dwar, Shakti Dwar and Karma Dwar** (knowledge, strength, duty) [S1][S6]. They sit **at the corners** [S3].
- No source says which creature goes with which named gate.

| Gate | Creature (paired statues both sides) | Side | Use |
|---|---|---|---|
| Gaja | elephant | north (NW corner) [S6][S11] | ceremonial, Lok Sabha; the national flag flies here [S1][S2] |
| Ashwa | horse | south (SW corner) [S6] (one source only) | ceremonial [S2] |
| Garuda | eagle-man, Vishnu's mount | east (E corner) [S6][S11] | ceremonial [S2] |
| Makar | sea creature (crocodile body, elephant trunk) | west side, faces the old Parliament [S1][S11] | public [S2] |
| Hamsa | swan | north-east [search snippet] | public [S2] |
| Shardula | lion body with a horse, elephant or parrot head [S6] | south-east [search snippet] | public [S2] |

- **Statues [E]:** carved stone, about 2.5–3.5 m tall, on 1–1.5 m red plinths, one each side of the doorway. The styles draw on temples in Karnataka, Odisha, Tamil Nadu and Madhya Pradesh [S2].
- **Ceremonial porches [E]:** projecting porch about 20 m wide, double-height buff columns, 6–9 broad red steps and a canopy carrying the Ashoka Chakra.
- **Public doors [E]:** smaller, single-storey projections.

## 4. Grounds

- **Courtyard:** the open-sky inner courtyard holds a **banyan tree** (national tree) [S1][S2][S3], with a café next to it [S9].
- **Lawns [E]:** flat lawns in strips, 40–60 m deep, between the facades and the roads.
  - Clipped hedges and rows of trees such as jamun and neem along Red Cross Road and Raisina Road.
  - Paths of red/beige stone paving.
- **Statues:** the Gandhi and Chanakya statues stand on the grounds [S1]. In 2024 the leader statues were moved to **Prerna Sthal**, between the old Parliament and the Library building [S12].
- **Boundary [E]:**
  - Red sandstone wall about 1–1.2 m high with black or dark-green iron railings on top, about 2.4 m high in all. Square stone piers every 3–4 m.
  - Gated vehicle entrances with sliding gates, boom barriers, road blockers and sentry posts.
  - The old Parliament's perimeter is a latticed sandstone jali railing [S13]; reuse that style.
- **Flagpoles:** the national flag at Gaja Dwar [S1]. Model one pole about 25 m tall [E].
- **Light poles [E]:** heritage-style black poles 6–8 m tall with lanterns (Central Vista style).
- **Parking [E]:** for VVIPs it is underground [S9]. At surface level, add small bays near the public doors.
- **Relation to the old Parliament [E, from OSM]:**
  - Centre to centre: **about 190–200 m**.
  - Clear gap: **about 40–50 m** of lawn and an internal road, from the new west facade to the old colonnade.
  - The Makar Dwar faces the old building [S11].

## 5. Interior

- **Lok Sabha (NW wing):**
  - **888 seats**, with **1,272** for joint sittings. It replaces the old Central Hall [S1][S3][S9].
  - About 3× the old chamber's size [S3][S4].
  - **Peacock theme**, with feather patterns carved on the walls and ceiling [search snippet][S2].
  - Main colour **green / teal** ("Indian agave green") [S1][S3]. Teal carpets [search snippet]. **Kesaria green stone from Udaipur** [S7].
  - Peacock motifs also on the accent wall behind the dais, the galleries, windows and grilles [S2].
  - Two MPs share each bench, and each desk has a touch screen [search snippet].
  - **Sengol** (about 1.5 m, silver with gold plating, a Nandi on top [S1]) stands in a glass enclosure to the **right of the Speaker's chair** [search snippet].
  - A wooden **Ashoka Chakra in sangwan (teak)** hangs above the chair [S1][S4].
  - Footprint about **55 × 41 m** from OSM, interior height about **15 m** [E]. Curved horseshoe tiers facing the dais, with public, press and VIP galleries on the upper level.
- **Rajya Sabha (SW wing):**
  - **384 seats** [S1][S3]. About 1.5× the old chamber [S2].
  - **Lotus theme** [S2][S4].
  - **Red / maroon** carpet and seat cushions [S3].
  - About **52 × 43 m**, about 15 m high [E]. Same tiered layout as the Lok Sabha, with lotus-petal coffers in the ceiling [E].
- **Constitution Hall / Central Foyer (centre):**
  - Triangular and about 30 m tall [S2].
  - **Makrana marble floor**, with a **brass ceiling and skylight** that give a golden glow [S2].
  - The ceiling shows the star map of **26 Jan 1950** [S2].
  - A **22 m Foucault pendulum** (36 kg) hangs here [S1].
  - Brass mural of the **Samudra Manthan** [S2].
  - The emblem sits on the roof above [S10].
  - Size about 45 m per side [E].
- **Foyers:** Kartavya, Gyan and Sankalp Mandap behind the ceremonial gates, with brass murals [S2].
- **Galleries:** Sthapatya, Shilp and Sangeet Deergha [S2].
- **Corridors:** 3.5 km in all [S2].
- **Central Lounge:** next to the courtyard [S3].
- **Offices** on all 4 floors (PM, ministers, Speaker, committees), plus committee rooms, a library and a canteen [S3][S9].
- **Materials:**
  - Teak from Nagpur/Maharashtra and 9,000 furniture pieces [S2][S4].
  - Bamboo floors from Tripura [S2][S4].
  - Hand-woven Bhadohi carpets from UP [S4].
  - Marble from Gujarat [S2].
- **Typical rooms [E]:**
  - Corridors about 3.5–4.5 m wide, ceilings about 4.5 m.
  - Offices about 6 × 8 m.
  - Committee rooms about 12 × 20 m.
  - Floors of beige stone or marble with red/green inlay borders.
  - Teak panelling and doors.

## 6. Old Parliament (Samvidhan Sadan), exterior

- **Shape:** circular, **560 ft (about 170.7 m) diameter**, circumference about 1/3 mile [S13][S14].
- **Colonnade:** a first-floor verandah ringed by **144 creamy sandstone columns, 27 ft (8.23 m) tall** [S14].
- **Colour:** red sandstone base, buff/cream upper walls and columns [S5][E].
- **Height:** about **21 m** to the parapet [E]. The roof is low, with a shallow dome over the Central Hall [E].
- **Lawns:** wide lawns on every side, behind a latticed sandstone jali boundary railing [S13].
- **Game position:** the OSM outline is missing from our map. Wikipedia's coordinates put the centre at about x -2097, z -476 [E].

## 7. Modeller checklist

1. **Ground:** lawn + paving slab, about 330 m × 300 m wedge between Red Cross Road and Raisina Road.
2. **Boundary:** red stone wall 1.1 m + railings to 2.4 m, 3 vehicle gates with booms.
3. **Podium:** triangle, side 210 m, corners chamfered 18 m, 1.8 m high, red.
4. **Main block:** same triangle inset 2 m, to 21 m, with a 1.5 m hollow 45 m-sided courtyard light well in the east wing.
5. **Facade materials:** red base 0–6 m, buff colonnade/jali band 6–17 m, red band, buff attic 17–21 m. Cornice projects 1.2 m.
6. **Columns:** square columns about 1 m, every 4.8 m on all sides. Jali panels between them.
7. **Ceremonial porches:** 3 at the corners (N/Gaja, S/Ashwa, E/Garuda), each 20 × 8 m, 12 m high, with 8 steps.
8. **Public doors:** 3 at mid-sides (W/Makar, NE/Hamsa, SE/Shardula), each 10 × 5 m.
9. **Guardian statues:** 12 in all, about 3 m on 1.2 m plinths.
10. **Central hall drum:** triangle side 45 m, rising to 33 m, with a brass skylight.
11. **Emblem:** 6.5 m bronze, four lions on an abacus, on a 1 m base on top. Top at 39.6 m.
12. **Courtyard:** banyan tree, about 15 m tall with a 20 m canopy, plus the café.
13. **Lok Sabha interior:** 55 × 41 m, 15 m high, teal, 888 seats on tiers, Speaker's dais, Sengol case on the right.
14. **Rajya Sabha interior:** 52 × 43 m, red, 384 seats.
15. **Site dressing:** flagpole 25 m at Gaja Dwar, 7 m lamp posts every 25 m, tree rows.
16. **Old Parliament:** cylinder 170.7 m, 144 columns 8.23 m tall, about 190–200 m WNW of the new centre.

## Sources

- S1 https://en.wikipedia.org/wiki/New_Parliament_House,_New_Delhi
- S2 https://tata.com/newsroom/business/ode-to-india-new-parliament-tata-projects
- S3 https://www.onmanorama.com/news/india/2023/05/27/new-parliament-building-inauguration-centra-vista-features.html
- S4 https://newindiasamachar.pib.gov.in/WriteReadData/flipbook/2023/Jun/2nd/English/files/basic-html/page23.html
- S5 https://www.studiomatrx.org/guides/new-parliament-of-india (secondary)
- S6 https://nextias.com/ca/?p=17299
- S7 https://www.indiatvnews.com/news/india/new-parliament-building-inauguration-10-things-to-know-about-the-temple-of-democracy-pm-modi-latest-updates-2023-05-28-872937 (search snippet)
- S8 https://www.stirworld.com/see-features-foundation-laid-for-four-storey-triangular-edifice-for-new-indian-parliament-complex
- S9 the same Stirworld article (entrances, café, basement VVIP access)
- S10 https://www.tribuneindia.com/news/nation/over-100-artisans-worked-for-nine-months-to-create-the-massive-national-emblem-411471/amp ; https://oneindia.com/india/pm-modi-unveils-6-5m-long-bronze-national-emblem-on-new-parliament-building-3432156.html
- S11 https://www.oneindia.com/india/6-gates-of-new-parliament-building-named-after-6-creatures-3637585.html ; https://sansadtv.nic.in/?p=35414
- S12 https://www.deccanherald.com/india/gandhi-ambedkar-shivaji-statues-not-removed-moved-to-parliament-house-complex-lok-sabha-secretariat-3056034
- S13 https://en.wikipedia.org/wiki/Samvidhan_Sadan
- S14 Lok Sabha "Guide to Parliament House" (loksabhadocs.sansad.in) and "Past to Future" brochure, quoted via search snippets
- "search snippet" = quoted in search results from Business Standard, Hindustan Times, Indian Express or India TV (2023); the full page could not be opened.
