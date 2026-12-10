# Land Play

A free parcel map for metro Atlanta. Tap a parcel to see the owner, acreage, parcel ID and, where the county publishes them, values and last sale. Data comes live from the Fulton, Clayton, DeKalb and Cobb county GIS map servers.

The `worker` folder (with `wrangler.toml` at the top level) is a small Cloudflare Worker named land-play that checks the shared password and looks up owner phone numbers through Tracerfy. The Tracerfy key and the password live only in the Worker's secret settings (`TRACERFY_KEY` and `PASSCODE`), never in this repository.
