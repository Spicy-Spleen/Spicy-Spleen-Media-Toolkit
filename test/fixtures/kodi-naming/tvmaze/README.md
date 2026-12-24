# TVmaze fixtures (real answers)

Recorded on 2026-11-24 from https://api.tvmaze.com (no key; generic User-Agent). Unchanged.
Data (c) TVmaze, CC BY-SA 4.0 — "Episode data from TVmaze.com".

- search_*.json            /search/shows?q=...
- episodes_1121_*.json     /shows/1121/episodes?specials=1   (Cowboy Bebop, 26 + 1 special)
- episodes_919_*.json      /shows/919/episodes?specials=1    (Attack on Titan, 89 + 32 specials)
- bydate_66198_*.json      /shows/66198/episodesbydate?date=...  (The Daily Show; 03-09 is a 404)
- show_1121.json           /shows/1121
- lookup_thetvdb_76885.json  /lookup/shows?thetvdb=76885 (recorded 2026-11-24; TVmaze answers with a
                             redirect to /shows/1121, saved after following it; ?imdb=tt0213338 gives
                             the same body)
- lookup_not_found.json    /lookup/shows?thetvdb=999999999 (a 404 with the body `null`)

Added 2026-11-24 (Dragon Ball 1986; TVmaze uses the DVD seasons 28/29/44/21/31 the owner's files follow):
- lookup_thetvdb_76666.json      /lookup/shows?thetvdb=76666 (redirects to /shows/2102; saved after following it)
- episodes_2102_dragon_ball.json /shows/2102/episodes?specials=1 (153 + 4 specials)
- search_dragon_ball.json        /search/shows?q=dragon%20ball
