[out:json][timeout:170][bbox:22.690,120.296,22.730,120.334];
(
  way["building"];
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"];
  way["railway"~"^(rail|subway|light_rail)$"];
  way["waterway"~"^(river|stream|canal|drain)$"];
  way["natural"~"^(water|wood|scrub|grassland)$"];
  way["landuse"~"^(industrial|residential|forest|grass|military|commercial|retail|construction|brownfield|farmland|meadow|recreation_ground|basin|reservoir)$"];
  way["leisure"~"^(park|stadium|pitch|sports_centre|golf_course|garden)$"];
  relation["natural"~"^(water|wood)$"];
  relation["landuse"~"^(industrial|forest|military)$"];
  relation["leisure"~"^(park|stadium)$"];
  node["railway"="station"];
  node["natural"="peak"];
);
out geom;
