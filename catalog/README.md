# Catalogue of genres and artists

`catalog.json` is what the first-run screens offer: about 1,150 genres and
30,000 artists from all over the world. It comes with the app, and installed
apps look for a newer one on `master` once a week and use it from the next start.

## Licence

This file is not under GOAMP's MIT licence.

- Genres are confirmed by listeners' votes from [MusicBrainz](https://musicbrainz.org),
  which are under [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).
  `catalog.json` is therefore under the same licence: credit MusicBrainz, no
  commercial use, share changes alike.
- Names, countries and photo names are from [Wikidata](https://www.wikidata.org) (CC0),
  listener counts from [ListenBrainz](https://listenbrainz.org) (CC0).
- Photos are not in the file. The app loads them from Wikimedia Commons, where
  each has its own author and licence; the artist card links to that page.

## Updating

`.github/workflows/catalog.yml` does this on the 2nd of every month and opens a
pull request. The repository setting "Allow GitHub Actions to create and approve
pull requests" (Settings, Actions, General) has to be on for that. CI does not
start by itself on such a pull request, so the job runs the catalogue's tests
before opening it. By hand:

```
node scripts/catalog/collect.mjs   # an hour or more; goes on where it stopped (.catalog-cache/, delete it to start anew)
node scripts/catalog/build.mjs
node scripts/catalog/check.mjs     # fails when known artists or genres are lost
```

Mistakes in the data are corrected in `scripts/catalog/fixes.mjs`, or better in
Wikidata and MusicBrainz themselves.

One genre or artist per line, see `unpack()` in `src/onboarding/catalog.ts`:

- genre: id, English name, Russian name, artists, parents, other spellings
- artist: Wikidata id, MusicBrainz id, name, other names, photo, country, part of the world, genres, how known
