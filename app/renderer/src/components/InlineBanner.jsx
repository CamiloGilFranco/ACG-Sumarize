import Icon from './Icon';

function InlineBanner({ error, status }) {
  if (!error && !status) return null;
  return (
    <>
      {error && (
        <p className="banner banner-error">
          <Icon name="alert" size={16} />
          {error}
        </p>
      )}
      {status && (
        <p className="banner banner-success">
          <Icon name="check" size={16} />
          {status}
        </p>
      )}
    </>
  );
}

export default InlineBanner;
