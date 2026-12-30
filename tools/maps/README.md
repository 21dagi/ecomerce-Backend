# Map files

`data/maps/` holds what the store needs from OpenStreetMap:

| File | Used by |
| --- | --- |
| `places.tsv.gz` | `pnpm places:load` |
| `roads.osm.pbf` | the `osrm` container. Car roads up to about 150 km around Addis Ababa |

## Renew them

A few times a year is enough. It needs Python 3 and can run on any computer.

```sh
pip install osmium
curl -LO https://download.openstreetmap.fr/extracts/africa/ethiopia-latest.osm.pbf
python prepare.py ethiopia-latest.osm.pbf ../../data/maps
```

Add `places` or `roads` at the end to make only one of the files. Then, in `backend/`:

```sh
docker compose restart osrm   # prepares the new roads, about a minute
pnpm places:load              # keeps what staff added, changed or hid
```

Places that are new or have moved are measured by the worker. Distances of the other places stay as they are, also when the roads changed. To measure everything again, change the starting point in Admin → Delivery by a few metres.

## Credit

Map data © OpenStreetMap contributors, under the [Open Database License](https://www.openstreetmap.org/copyright). The credit must be visible wherever places are searched.
