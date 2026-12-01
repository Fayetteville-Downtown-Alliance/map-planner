#!/usr/bin/env python3
# /// script
# requires-python = ">=3.13,<3.14"
# dependencies = ["pyproj==3.8.0", "pyshp==3.1.10", "shapely==2.2.0"]
# ///
"""Build pinned Cumberland County and Fayetteville road reference data.

Run with uv run scripts/gis/import-cumberland-roads.py --cache-dir /path/to/tiger-cache.
Pass --check to compare a fresh build with the checked-in artifacts.
"""

import argparse
from collections import Counter, defaultdict
from hashlib import file_digest
from io import BytesIO
import json
from math import ceil, floor
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

from pyproj import CRS, Transformer, network
import shapefile
from shapely import prepare, transform
from shapely.geometry import shape


ROOT = Path(__file__).resolve().parents[2]
EDITION = '2026'
RELEASE_URL = 'https://www.census.gov/geographies/mapping-files/2026/geo/tiger-line-file.html'
DOWNLOAD_ROOT = 'https://www2.census.gov/geo/tiger/TIGER2026'
SOURCE_CRS = CRS.from_epsg(4269)
OVERLAY_CRS = CRS.from_epsg(26917)
WGS84 = CRS.from_epsg(4326)
DECIMALS = 7
MOTOR_ROAD_CLASSES = frozenset({'S1100', 'S1200', 'S1400', 'S1630', 'S1640'})
CITY = 'fayetteville-city'
COUNTY = 'cumberland-county'
FEATURE_NAMES = (
    'FEATNAMES/tl_2026_37051_featnames.zip',
    '59370a435044cc67bc48e14f4d9647a8c6177a282998bd8abfd6c2ff3a8dd601',
)

ARCHIVES = {
    'countyBoundary': (
        'COUNTY/tl_2026_us_county.zip',
        'b527c9ba7aeb8f17ef118f026eae5e5a938aa1d00b873bc32342d0dce59321c0',
    ),
    'cityBoundary': (
        'PLACE/tl_2026_37_place.zip',
        'd309e8969e5535c3c66245fdd2ba194af9210128e4ab6e0716ec238bfb180328',
    ),
    'roadEdges': (
        'EDGES/tl_2026_37051_edges.zip',
        'e487226d2f53d3bf0ae5782ce65dd4f91f4b6bbc2238e5b28014d2844db201ae',
    ),
}


def check_digest(path, expected):
    with path.open('rb') as source:
        actual = file_digest(source, 'sha256').hexdigest()
    if actual != expected:
        raise ValueError(f'Unexpected SHA-256 for {path.name}: {actual}')


def cached_archive(cache, relative_path, expected):
    path = cache / Path(relative_path).name
    if path.exists():
        check_digest(path, expected)
        return path

    url = f'{DOWNLOAD_ROOT}/{relative_path}'
    with TemporaryDirectory(dir=cache) as temporary:
        downloaded = Path(temporary) / path.name
        with urlopen(url, timeout=60) as response, downloaded.open('wb') as target:
            while chunk := response.read(1024 * 1024):
                target.write(chunk)
        check_digest(downloaded, expected)
        downloaded.replace(path)
    return path


def open_archive(path):
    with ZipFile(path) as archive:
        projection = archive.read(f'{path.stem}.prj').decode('ascii')
    if not CRS.from_wkt(projection).equals(SOURCE_CRS, ignore_axis_order=True):
        raise ValueError(f'Unexpected projection for {path.name}')
    return shapefile.Reader(str(path))


def project(geometry, projection):
    return transform(geometry, projection.transform, interleaved=False)


def read_boundary(reader, geoid, to_overlay):
    feature = next((row for row in reader.iterShapeRecords() if row.record.GEOID == geoid), None)
    if feature is None:
        raise ValueError(f'Missing TIGER boundary {geoid}')
    polygon = project(shape(feature.shape.__geo_interface__), to_overlay)
    if polygon.geom_type not in {'Polygon', 'MultiPolygon'} or polygon.is_empty or not polygon.is_valid:
        raise ValueError(f'Invalid TIGER boundary geometry {geoid}')
    prepare(polygon)
    return polygon


def line_parts(geometry):
    if geometry.is_empty:
        return
    if geometry.geom_type == 'LineString':
        yield geometry
    elif geometry.geom_type in {'MultiLineString', 'GeometryCollection'}:
        for part in geometry.geoms:
            yield from line_parts(part)


def round_line(line):
    coordinates = []
    for lon, lat in line.coords:
        position = (round(lon, DECIMALS), round(lat, DECIMALS))
        if not coordinates or position != coordinates[-1]:
            coordinates.append(position)
    return coordinates


def projected_records(geometry, edge_id, name, to_wgs84):
    # A clipped or multipart source edge can become separate lines. The TLID remains
    # in the ID, and no line crosses a gap between parts.
    lines = sorted(
        round_line(project(line, to_wgs84))
        for line in line_parts(geometry)
    )
    lines = [line for line in lines if len(line) >= 2]
    if len(lines) == 1:
        return [[edge_id, name, lines[0]]]
    return [[f'{edge_id}-{index}', name, line] for index, line in enumerate(lines, 1)]


def wgs84_bounds(polygon, to_wgs84):
    west, south, east, north = project(polygon, to_wgs84).bounds
    scale = 10**DECIMALS
    return [floor(west * scale) / scale, floor(south * scale) / scale,
            ceil(east * scale) / scale, ceil(north * scale) / scale]


def build_catalog(cache):
    network.set_network_enabled(False)
    to_overlay = Transformer.from_crs(SOURCE_CRS, OVERLAY_CRS, always_xy=True, allow_ballpark=False)
    to_wgs84 = Transformer.from_crs(OVERLAY_CRS, WGS84, always_xy=True, allow_ballpark=False)
    inputs = {}
    readers = {}
    for key, (relative_path, sha256) in ARCHIVES.items():
        archive = cached_archive(cache, relative_path, sha256)
        reader = open_archive(archive)
        readers[key] = reader
        inputs[key] = {
            'url': f'{DOWNLOAD_ROOT}/{relative_path}',
            'sha256': sha256,
            'records': len(reader),
        }

    county = read_boundary(readers['countyBoundary'], '37051', to_overlay)
    city = read_boundary(readers['cityBoundary'], '3722920', to_overlay)
    outside_county_m2 = city.difference(county).area
    if outside_county_m2 > 0:
        raise ValueError('Fayetteville extends into another county. Include that county before importing.')

    matched_classes = Counter()
    outside = 0
    seen_tlids = set()
    county_roads = []
    city_roads = []
    city_shared_ids = []
    for row in readers['roadEdges'].iterShapeRecords():
        record = row.record
        name = ' '.join(record.FULLNAME.split())
        if record.ROADFLG != 'Y' or record.MTFCC not in MOTOR_ROAD_CLASSES or not name:
            continue

        matched_classes[record.MTFCC] += 1
        if record.TLID in seen_tlids:
            raise ValueError(f'Duplicate TIGER edge TLID {record.TLID}')
        seen_tlids.add(record.TLID)

        source_line = project(shape(row.shape.__geo_interface__), to_overlay)
        if source_line.geom_type not in {'LineString', 'MultiLineString'} or not source_line.is_valid:
            raise ValueError(f'Invalid TIGER line for TLID {record.TLID}')
        county_line = source_line if county.covers(source_line) else county.intersection(source_line)
        county_records = projected_records(county_line, f'tiger-{record.TLID}', name, to_wgs84)
        if not county_records:
            outside += 1
            continue
        county_roads.extend(county_records)
        if city.covers(county_line):
            city_shared_ids.extend(road[0] for road in county_records)
        elif city.intersects(county_line):
            city_roads.extend(projected_records(
                city.intersection(county_line), f'tiger-city-{record.TLID}', name, to_wgs84,
            ))

    # IDs stay scoped to this edition, and checked-in order is independent of DBF row order.
    regions = {
        CITY: {
            'bounds': wgs84_bounds(city, to_wgs84),
            'roads': sorted(city_roads),
            'sharedIds': sorted(city_shared_ids),
        },
        COUNTY: {
            'bounds': wgs84_bounds(county, to_wgs84),
            'roads': sorted(county_roads),
        },
    }
    inputs['countyBoundary']['geoid'] = '37051'
    inputs['cityBoundary']['geoid'] = '3722920'
    inputs['cityBoundary']['outsideCountyM2'] = outside_county_m2
    inputs['roadEdges']['roadFlag'] = 'Y'
    inputs['roadEdges']['requiresFullName'] = True
    inputs['roadEdges']['selectedMtfcc'] = {
        code: matched_classes[code] for code in sorted(MOTOR_ROAD_CLASSES)
    }
    inputs['roadEdges']['sourceEdgesWithoutCountyLine'] = outside
    inputs['geometry'] = {
        'sourceCrs': SOURCE_CRS.to_string(),
        'overlayCrs': OVERLAY_CRS.to_string(),
        'outputCrs': WGS84.to_string(),
        'outputAxisOrder': 'longitude, latitude',
        'overlayOperation': to_overlay.definition,
        'outputOperation': to_wgs84.definition,
        'coordinateDecimals': DECIMALS,
    }

    catalog = {'edition': EDITION, 'regions': regions, 'inputs': inputs}
    metadata = {
        region_id: {
            'sourceId': 'us-census-tiger-roads',
            'edition': EDITION,
            'url': RELEASE_URL,
            'attribution': 'U.S. Census Bureau, 2026 TIGER/Line Shapefiles',
            'bounds': region['bounds'],
            'count': len(region['roads']) + len(region.get('sharedIds', [])),
        } for region_id, region in regions.items()
    }
    return catalog, metadata


def street_chains(members, ends):
    adjacent = defaultdict(list)
    for edge_id in sorted(members):
        start, end = ends[edge_id]
        adjacent[start].append(edge_id)
        adjacent[end].append(-edge_id)
    remaining = set(members)

    def walk(start, edge):
        chain, nodes = [], [start]
        while abs(edge) in remaining:
            remaining.remove(abs(edge))
            chain.append(edge)
            end = ends[abs(edge)][1 if edge > 0 else 0]
            nodes.append(end)
            candidates = [other for other in adjacent[end] if abs(other) in remaining]
            if end == start or len(adjacent[end]) != 2 or len(candidates) != 1:
                break
            edge = candidates[0]
        if nodes[0] == nodes[-1] and len(chain) > 1:
            # Offer each arc explicitly. One pair of points cannot identify a loop path.
            split = len(chain) // 2
            yield chain[:split], nodes[:split + 1]
            yield chain[split:], nodes[split:]
        else:
            yield chain, nodes

    for node in sorted(adjacent):
        if len(adjacent[node]) != 2:
            for edge_id in adjacent[node]:
                if abs(edge_id) in remaining:
                    yield from walk(node, edge_id)
    while remaining:
        edge_id = min(remaining)
        yield from walk(ends[edge_id][0], edge_id)


def street_stops(nodes, name, member_edges, by_node, positions, road_degree):
    labels = {}
    for i, node in enumerate(nodes):
        streets = by_node[node]
        cross = sorted({street for edge, street in streets if edge not in member_edges and street != name},
                       key=lambda street: (street.casefold(), street))
        if cross:
            labels[i] = ' / '.join(cross[:2])
        elif i in (0, len(nodes) - 1):
            labels[i] = 'Dead end' if road_degree[node] == 1 else 'Street limit'
    for label, count in Counter(labels.values()).items():
        if count <= 1:
            continue
        indices = [i for i in labels if labels[i] == label]
        if count == 2:
            a, b = (positions[nodes[i]] for i in indices)
            axis = max(range(2), key=lambda index: abs(a[index] - b[index]))
            directions = ('west junction', 'east junction') if axis == 0 else ('south junction', 'north junction')
            if a[axis] == b[axis] or label in ('Dead end', 'Street limit'):
                directions = ('first limit', 'last limit')
            for i, direction in zip(sorted(indices, key=lambda i: positions[nodes[i]][axis]), directions):
                labels[i] += f' ({direction})'
        else:
            for number, i in enumerate(indices, 1):
                labels[i] += f' ({number})'
    return sorted(labels.items())


def build_streets(cache, catalog):
    rows = {row[0]: row for row in catalog['regions'][COUNTY]['roads']}
    # Only exact source endpoints establish a connection. A clipped or multipart record
    # can still be offered on its own without grafting it back to the provider node.
    road_archive = cached_archive(cache, *ARCHIVES['roadEdges'])
    ends, positions = {}, {}
    road_degree = Counter()
    for row in open_archive(road_archive).iterShapeRecords():
        record = row.record
        if record.ROADFLG == 'Y':
            road_degree.update((record.TNIDF, record.TNIDT))
        entry = rows.get(f'tiger-{record.TLID}')
        if entry is None:
            continue
        source_start, source_end = (tuple(round(v, DECIMALS) for v in point)
                                    for point in (row.shape.points[0], row.shape.points[-1]))
        if (entry[2][0], entry[2][-1]) != (source_start, source_end):
            continue
        for node, position in [(record.TNIDF, source_start), (record.TNIDT, source_end)]:
            if positions.setdefault(node, position) != position:
                raise ValueError(f'Conflicting coordinates for source node {node}')
        ends[record.TLID] = (record.TNIDF, record.TNIDT)

    feature_archive = cached_archive(cache, *FEATURE_NAMES)
    with ZipFile(feature_archive) as archive:
        dbf = archive.read(f'{feature_archive.stem}.dbf')
    groups = defaultdict(set)
    for feature in shapefile.Reader(dbf=BytesIO(dbf)).iterRecords():
        name = ' '.join(feature.FULLNAME.split())
        if feature.TLID in ends and name and feature.LINEARID.isdecimal():
            groups[(feature.LINEARID, name)].add(feature.TLID)

    result = {}
    for region_id, region in catalog['regions'].items():
        available = {row[0]: row for row in region['roads']}
        available.update((key, rows[key]) for key in region.get('sharedIds', []))
        eligible = {edge for edge in ends if f'tiger-{edge}' in available}
        by_node = defaultdict(list)
        for edge in eligible:
            for node in set(ends[edge]):
                by_node[node].append((edge, rows[f'tiger-{edge}'][1]))
        covered = set()
        courses = []
        for (linear_id, name), edge_ids in sorted(groups.items()):
            for chain, nodes in street_chains(edge_ids & eligible, ends):
                if nodes[0] == nodes[-1]:
                    # An isolated circular edge needs separate limit positions on the map.
                    continue
                key = f'street1-{linear_id}-{min(map(abs, chain))}'
                stops = street_stops(nodes, name, edge_ids, by_node, positions, road_degree)
                vertices = 1 + sum(len(rows[f'tiger-{abs(edge)}'][2]) - 1 for edge in chain)
                if len(chain) > 256 or vertices > 2000:
                    raise ValueError(f'Street {key} exceeds the accepted reference size in {region_id}')
                courses.append([key, name, chain, stops])
                covered.update(f'tiger-{abs(edge)}' for edge in chain)
        for key in sorted(available.keys() - covered):
            name = available[key][1]
            courses.append([key, name, [], [[0, 'Start of segment'], [1, 'End of segment']]])
        if len(courses) != len({row[0] for row in courses}):
            raise ValueError(f'Duplicate street IDs in {region_id}')
        result[region_id] = courses
    return {
        'edition': EDITION,
        'topologyVersion': 'street1',
        'featureNames': {'url': f'{DOWNLOAD_ROOT}/{FEATURE_NAMES[0]}', 'sha256': FEATURE_NAMES[1]},
        'regions': result,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir', type=Path, required=True, help='Where to keep original Census archives')
    parser.add_argument('--check', action='store_true', help='Verify the checked-in outputs')
    args = parser.parse_args()
    cache = args.cache_dir.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    catalog, metadata = build_catalog(cache)
    streets = build_streets(cache, catalog)
    outputs = {
        ROOT / 'apps/api/src/data/cumberland-roads.json':
            json.dumps(catalog, ensure_ascii=False, separators=(',', ':')),
        ROOT / 'packages/domain/src/regional-road-catalogs.json':
            json.dumps(metadata, ensure_ascii=False, indent=2),
        ROOT / 'apps/api/src/data/cumberland-streets.json':
            json.dumps(streets, ensure_ascii=False, separators=(',', ':')),
    }
    for path, content in outputs.items():
        if args.check:
            if path.read_bytes() != (content + '\n').encode('utf-8'):
                raise SystemExit(f'Catalog has drifted: {path.relative_to(ROOT)}')
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content + '\n', encoding='utf-8', newline='\n')

    for region_id, region in metadata.items():
        print(f"{region_id}: {region['count']:,} road lines")


if __name__ == '__main__':
    main()
