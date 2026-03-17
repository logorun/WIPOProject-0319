# WIPO Data Expansion Design

## Overview
扩展 WIPO 爬虫的数据抓取能力，支持更多字段和详细页面抓取。

## New Data Fields

### Phase 1 (High Priority)
| Field | Type | Description |
|-------|------|-------------|
| image_path | string | Local path to trademark image |
| image_url | string | URL to trademark image on WIPO |
| goods_services | JSON | Array of {class, description} for Nice classes |
| priority_date | string | Priority claim date (YYYY-MM-DD) |
| priority_number | string | Priority application number |
| priority_country | string | Priority country code |

### Phase 2 (Medium Priority)
| Field | Type | Description |
|-------|------|-------------|
| trademark_type | enum | Word, Figurative, 3D, Sound, Position, Pattern, Color |
| agent_name | string | Representative/Agent name |
| agent_country | string | Agent country code |
| renewal_history | JSON | Array of renewal dates |
| expiry_date | string | Registration expiry date |

## API Usage

### Basic Query (Existing)
```json
POST /api/v1/tasks
{
  "trademarks": ["NIKE"]
}
```

### Detailed Query (New)
```json
POST /api/v1/tasks
{
  "trademarks": ["NIKE"],
  "options": {
    "detailed": true,
    "includeImages": true,
    "includeGoodsServices": true,
    "includePriority": true,
    "includeAgent": true
  }
}
```

## Architecture

### Data Flow
1. Client submits task with extraction options
2. Queue processor receives job with options
3. Basic search performed (existing)
4. If detailed=true, detail pages scraped for each result
5. Extended data merged into results
6. Data saved to cache with extended fields

### Files
- `api/migrations/002_add_extended_fields.sql` - Database schema
- `api/src/services/detailScraper.js` - Detail page scraper
- `api/src/utils/validators.js` - Data validation
- `api/src/models/database.js` - Extended cacheDB
- `api/worker/queryWorker.js` - Worker integration
- `api/src/controllers/extractController.js` - API options support

## Performance Considerations

### Latency Impact
- Basic query: ~30s per trademark
- Detailed query: +2-3s per result (detail page navigation)

### Rate Limiting
- Detail scraping adds additional requests
- Implemented delay between detail scrapes (3-5s random)

### Caching
- Extended data cached same as basic data
- `is_detailed` flag distinguishes cached data quality

## Error Handling
- Detail scraping failures don't fail entire query
- Individual record errors logged but processing continues
- Validation errors logged but data still stored

## Future Enhancements
- Parallel detail page scraping (batch)
- Image processing (resize, format conversion)
- Incremental updates (only changed fields)
- Export format options (include extended fields in Excel)
