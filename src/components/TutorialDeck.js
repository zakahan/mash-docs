import React, {useState} from 'react';

export function ScenarioDeck({items, defaultIndex = 0}) {
  const [active, setActive] = useState(defaultIndex);
  const current = items[active] || items[0];
  return (
    <div className="tdeck">
      <div className="tdeck__tabs" role="tablist">
        {items.map((item, index) => {
          const selected = index === active;
          return (
            <button
              key={item.id || index}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`tdeck__tab${selected ? ' tdeck__tab--active' : ''}`}
              onClick={() => setActive(index)}
            >
              <span className="tdeck__tab-top">
                <span className="tdeck__tab-title">{item.title}</span>
                {item.badge ? (
                  <span className={`tdeck__badge${item.tone ? ` tdeck__badge--${item.tone}` : ''}`}>
                    {item.badge}
                  </span>
                ) : null}
              </span>
              {item.summary ? <span className="tdeck__tab-desc">{item.summary}</span> : null}
            </button>
          );
        })}
      </div>
      {current?.content ? (
        <div className="tdeck__panel" role="tabpanel">
          {current.content}
        </div>
      ) : null}
    </div>
  );
}

export function Workbench({left, right}) {
  return (
    <div className="twb">
      <div className="twb__left">{left}</div>
      <aside className="twb__right">{right}</aside>
    </div>
  );
}

export function SpecList({items}) {
  return (
    <dl className="tspec">
      {items.map((item, index) => (
        <div key={item.title || index} className="tspec__row">
          <dt className="tspec__term">
            {item.step ? <span className="tspec__num">{item.step}</span> : null}
            {item.code ? <code>{item.code}</code> : <span className="tspec__title">{item.title}</span>}
            {item.meta ? <small className="tspec__meta">{item.meta}</small> : null}
          </dt>
          <dd className="tspec__desc">{item.body}</dd>
        </div>
      ))}
    </dl>
  );
}
