# TMDB fixtures (real answers)

Recorded on 2026-11-24 from https://api.themoviedb.org/3 with the owner's key (short API Key,
sent as `api_key=`; language `en-US`; generic User-Agent). Bodies saved unchanged. The key is
only in the request URL, never in an answer; every file was checked for it before committing.
This product uses the TMDB API but is not endorsed or certified by TMDB.

- search_cowboy_bebop.json   /search/tv?query=cowboy%20bebop&include_adult=false&page=1
                              (30991 = 1998 anime, 84469 = 2021 Netflix live action)
- search_empty.json          /search/tv?query=zzqx%20no%20such%20show%20qxzz... (no results)
- tv_30991.json              /tv/30991?append_to_response=external_ids  (Specials 3, Season 1 26)
- tv_84469.json              /tv/84469?append_to_response=external_ids
- season_30991_0.json        /tv/30991/season/0   (3 specials)
- season_30991_1.json        /tv/30991/season/1   (26 episodes, original TV Tokyo BROADCAST order:
                              S01E01 = Stray Dog Strut, Asteroid Blues = S01E13. TVmaze uses DVD order.)
- error_401.json             a search sent with a made-up key (all zeros)

To record again (Git Bash or PowerShell, from the project folder): a small Node script reads
`tmdbApiKey` from `%APPDATA%\SpicySpleen\settings.json`, fetches each path above with
`&language=en-US&api_key=<key>` (`?language=` when the path has no `?`), and saves the body.
Save into a scratch folder first, search each file for the key, then copy here.
(A long "API Read Access Token" goes in an `Authorization: Bearer` header instead.)

Added 2026-11-24 (same way; Media Organizer fixes after the owner's Dragon Ball run):
- search_dragon_ball.json       /search/tv?query=dragon%20ball&include_adult=false&page=1
                                (TMDB's own order: Dragon Ball Z first, Dragon Ball 1986 = 12609 is 7th)
- search_dragon_ball_1986.json  the same with &first_air_date_year=1986 (only 12609)
- tv_12609.json                 /tv/12609?append_to_response=external_ids (Dragon Ball 1986, 153 episodes)
- season_12609_0.json           /tv/12609/season/0 (2 specials)
- season_12609_1.json           /tv/12609/season/1 (153 episodes, ONE season, absolute numbering;
                                E51 "Beware of Robot" carries E50's air date 1987-02-11: a TMDB data error)
- tv_12971.json                 /tv/12971?append_to_response=external_ids (Dragon Ball Z 1989, 291 episodes)
