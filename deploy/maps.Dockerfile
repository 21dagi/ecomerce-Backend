# The road distance calculator with the roads already prepared, so the server
# needs neither the map file nor the 750 MB of memory to prepare it.
#   docker build -f deploy/maps.Dockerfile -t gibe-maps data/maps
FROM ghcr.io/project-osrm/osrm-backend@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b AS roads
WORKDIR /data
COPY roads.osm.pbf .
RUN osrm-extract -p /opt/car.lua roads.osm.pbf \
  && osrm-partition roads.osrm \
  && osrm-customize roads.osrm \
  && rm roads.osm.pbf

FROM ghcr.io/project-osrm/osrm-backend@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b
WORKDIR /data
COPY --from=roads /data ./
EXPOSE 5000
ENTRYPOINT ["osrm-routed"]
CMD ["--algorithm", "mld", "--max-table-size", "1000", "/data/roads.osrm"]
