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
from collections import Counter
from hashlib import file_digest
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache-dir', type=Path, required=True, help='Where to keep original Census archives')
    parser.add_argument('--check', action='store_true', help='Verify the checked-in outputs')
    args = parser.parse_args()
    cache = args.cache_dir.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    catalog, metadata = build_catalog(cache)
    outputs = {
        ROOT / 'apps/api/src/data/cumberland-roads.json':
            json.dumps(catalog, ensure_ascii=False, separators=(',', ':')),
        ROOT / 'packages/domain/src/regional-road-catalogs.json':
            json.dumps(metadata, ensure_ascii=False, indent=2),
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
